// The text of the bridge program (PowerShell 5.1). Kept free of backticks and dollar-brace so it can live in a raw template string.
// UNVERIFIED: never run against a real SQL Server (connection, SqlDataReader, -SqlUser), a corporate proxy or a real https address.
// __BRIDGE_URL__ is replaced by program.ts. ASCII only: Windows PowerShell 5.1 reads a file without a byte-order mark as ANSI.
export const BRIDGE_SCRIPT = String.raw`<#
.SYNOPSIS
  BPMSquare migration bridge. Reads your old database and hands the rows to BPMSquare. It only reads.

.DESCRIPTION
  Run this on a Windows server that can reach the old SQL Server database. Nothing is installed.
  The program only calls out to BPMSquare over https. Nobody calls in, so no firewall rule is opened.

  What it does, so you can check it before you run it:
    1. It signs in to the database (Windows sign-in, or -SqlUser) with ApplicationIntent=ReadOnly and READ UNCOMMITTED isolation.
    2. It asks BPMSquare which SELECT to run next, runs it, and sends the rows back in chunks (gzip, https only).
    3. It refuses every statement that is not one single SELECT (or WITH ... SELECT). See Test-SelectOnly below.
    4. The token is only kept in memory. It is never printed and never written to disk. The SQL password is asked for and never stored.

  Stop it at any time with Ctrl+C.

.PARAMETER Server
  The SQL Server to read, for example SQLSRV01 or SQLSRV01\AX. Asked for when missing.

.PARAMETER Database
  The old database, for example MicrosoftDynamicsAX. Asked for when missing.

.PARAMETER Token
  The token shown once in BPMSquare. Asked for with a hidden prompt when missing.

.PARAMETER SqlUser
  Optional. A SQL Server login. The password is asked for with a hidden prompt. Without it, your Windows sign-in is used.

.PARAMETER Check
  Only tests both connections (the database and BPMSquare), then stops.

.EXAMPLE
  .\BPMSquare-Bridge.ps1 -Server SQLSRV01 -Database MicrosoftDynamicsAX -Check
  .\BPMSquare-Bridge.ps1 -Server SQLSRV01 -Database MicrosoftDynamicsAX
#>
[CmdletBinding()]
param(
  [string]$Server,
  [string]$Database,
  [string]$Token,
  [string]$SqlUser,
  [switch]$Check
)

$ErrorActionPreference = 'Stop'

$script:BridgeVersion = '1.0.0'
$script:BaseUrl = '__BRIDGE_URL__'
$script:MaxChunkChars = 2000000
$script:CommandTimeoutSeconds = 7200
$script:RetrySeconds = @(2, 5, 10, 20, 30, 60, 60, 60)
$script:IdlePauseSeconds = 30
$script:ExitWhenIdle = $false
$script:Inv = [System.Globalization.CultureInfo]::InvariantCulture
$script:Utf8 = New-Object System.Text.UTF8Encoding($false)
$script:AuthToken = $null
$script:Credential = $null
$script:SqlServer = $null
$script:SqlDatabase = $null
$script:Conn = $null
$script:Seq = 0
$script:LF = [string][char]10
$script:CR = [string][char]13

# ---- console ------------------------------------------------------------------------------------------------------------------------------

function Write-Status([string]$Text) {
  Write-Host -NoNewline ($script:CR + (Get-Date -Format 'HH:mm:ss') + '  ' + $Text.PadRight(70))
}

function Write-Line([string]$Text, [string]$Color) {
  $line = $script:CR + (Get-Date -Format 'HH:mm:ss') + '  ' + $Text.PadRight(70)
  if ($Color) { Write-Host $line -ForegroundColor $Color } else { Write-Host $line }
}

function Hide-Secrets([string]$Text) {
  if ($null -eq $Text) { return '' }
  if ($script:AuthToken) { $Text = $Text.Replace($script:AuthToken, '***') }
  if ($Text.Length -gt 1000) { $Text = $Text.Substring(0, 1000) }
  return $Text
}

function Read-Secret([string]$Prompt) {
  $secure = Read-Host -Prompt $Prompt -AsSecureString
  $ptr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

# ---- the statement check: one SELECT, nothing that writes ---------------------------------------------------------------------------------

$script:SqlMarks = [char[]]@('-', '/', "'", '"', '[')

# Replaces comments, 'strings', [bracketed names] and "quoted names" by empty placeholders, so a word inside them never counts.
# Returns $null when something is left open (an unfinished string, name or comment).
function Remove-SqlLiterals([string]$Sql) {
  $sb = New-Object System.Text.StringBuilder
  $i = 0
  $n = $Sql.Length
  while ($i -lt $n) {
    $c = $Sql[$i]
    $d = [char]0
    if ($i + 1 -lt $n) { $d = $Sql[$i + 1] }
    if ($c -eq [char]'-' -and $d -eq [char]'-') {
      $j = $Sql.IndexOf($script:LF, $i, [System.StringComparison]::Ordinal)
      [void]$sb.Append(' ')
      if ($j -lt 0) { $i = $n } else { $i = $j }
    }
    elseif ($c -eq [char]'/' -and $d -eq [char]'*') {
      $depth = 1
      $i += 2
      while ($i -lt $n -and $depth -gt 0) {
        if ($Sql[$i] -eq [char]'/' -and $i + 1 -lt $n -and $Sql[$i + 1] -eq [char]'*') { $depth++; $i += 2 }
        elseif ($Sql[$i] -eq [char]'*' -and $i + 1 -lt $n -and $Sql[$i + 1] -eq [char]'/') { $depth--; $i += 2 }
        else { $i++ }
      }
      if ($depth -gt 0) { return $null }
      [void]$sb.Append(' ')
    }
    elseif ($c -eq [char]"'" -or $c -eq [char]'"' -or $c -eq [char]'[') {
      $close = $c
      if ($c -eq [char]'[') { $close = [char]']' }
      $i++
      $closed = $false
      while ($i -lt $n) {
        $j = $Sql.IndexOf($close, $i)
        if ($j -lt 0) { break }
        if ($j + 1 -lt $n -and $Sql[$j + 1] -eq $close) { $i = $j + 2; continue }
        $closed = $true
        $i = $j + 1
        break
      }
      if (-not $closed) { return $null }
      if ($c -eq [char]'[') { [void]$sb.Append(' [] ') } elseif ($c -eq [char]'"') { [void]$sb.Append(' "" ') } else { [void]$sb.Append(" '' ") }
    }
    else {
      $j = -1
      if ($i + 1 -lt $n) { $j = $Sql.IndexOfAny($script:SqlMarks, $i + 1) }
      if ($j -lt 0) { $j = $n }
      [void]$sb.Append($Sql.Substring($i, $j - $i))
      $i = $j
    }
  }
  return $sb.ToString()
}

$script:WriteWords = '(?<![A-Za-z0-9_@#$])(insert|update|delete|merge|drop|alter|create|exec|execute|truncate|grant|revoke|deny|into|openrowset|openquery|opendatasource|openxml|bulk|backup|restore|dbcc|declare|set|use|go|kill|shutdown|reconfigure|waitfor|checkpoint)(?![A-Za-z0-9_@#$])'
$script:SystemProcs = '(?<![A-Za-z0-9_@#$])(xp_|sp_)'

# Returns $null when the statement is one SELECT (or WITH ... SELECT) and writes nothing, otherwise the reason it is refused.
function Test-SelectOnly([string]$Sql) {
  if ([string]::IsNullOrWhiteSpace($Sql)) { return 'empty statement' }
  $clean = Remove-SqlLiterals $Sql
  if ($null -eq $clean) { return 'unfinished string, name or comment' }
  if ($clean.Contains(';')) { return 'more than one statement (;)' }
  $text = $clean.Trim()
  if ($text -notmatch '^(?i:select|with)(?![A-Za-z0-9_@#$])') { return 'does not start with SELECT or WITH' }
  if ($text -cnotmatch '(?i)(?<![A-Za-z0-9_@#$])select(?![A-Za-z0-9_@#$])') { return 'no SELECT in the statement' }
  $word = [regex]::Match($text, $script:WriteWords, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
  if ($word.Success) { return ('the word ' + $word.Value.ToUpper() + ' is not allowed') }
  $proc = [regex]::Match($text, $script:SystemProcs, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
  if ($proc.Success) { return ('names starting with ' + $proc.Value + ' are not allowed') }
  return $null
}

# ---- JSON, written by hand so numbers and dates never depend on the culture of this machine -------------------------------------------

function Add-JsonString([System.Text.StringBuilder]$Sb, [string]$Text) {
  [void]$Sb.Append('"')
  if ($Text -match '[\\"\x00-\x1f]') {
    foreach ($ch in $Text.ToCharArray()) {
      $code = [int]$ch
      if ($code -eq 34) { [void]$Sb.Append('\"') }
      elseif ($code -eq 92) { [void]$Sb.Append('\\') }
      elseif ($code -lt 32) {
        $esc = switch ($code) { 8 { '\b' } 9 { '\t' } 10 { '\n' } 12 { '\f' } 13 { '\r' } default { '\u' + $code.ToString('x4') } }
        [void]$Sb.Append($esc)
      }
      else { [void]$Sb.Append($ch) }
    }
  }
  else { [void]$Sb.Append($Text) }
  [void]$Sb.Append('"')
}

# Whole numbers and decimals stay numbers while a JavaScript number holds them exactly (15 digits); longer ones travel as text.
function Add-JsonNumberText([System.Text.StringBuilder]$Sb, [string]$Text) {
  $digits = $Text.Length
  if ($Text.StartsWith('-')) { $digits-- }
  if ($Text.Contains('.')) { $digits-- }
  if ($digits -gt 15) { [void]$Sb.Append('"').Append($Text).Append('"') } else { [void]$Sb.Append($Text) }
}

function Add-JsonValue([System.Text.StringBuilder]$Sb, $v) {
  if ($null -eq $v -or $v -is [System.DBNull]) { [void]$Sb.Append('null'); return }
  if ($v -is [string]) { Add-JsonString $Sb $v; return }
  if ($v -is [bool]) { if ($v) { [void]$Sb.Append('true') } else { [void]$Sb.Append('false') }; return }
  if ($v -is [int] -or $v -is [int16] -or $v -is [byte] -or $v -is [sbyte] -or $v -is [uint16] -or $v -is [uint32]) {
    [void]$Sb.Append($v.ToString($script:Inv)); return
  }
  if ($v -is [long] -or $v -is [uint64] -or $v -is [decimal]) { Add-JsonNumberText $Sb ($v.ToString($script:Inv)); return }
  if ($v -is [double] -or $v -is [single]) {
    if ([double]::IsNaN([double]$v) -or [double]::IsInfinity([double]$v)) { [void]$Sb.Append('null'); return }
    Add-JsonNumberText $Sb ($v.ToString('R', $script:Inv)); return
  }
  if ($v -is [datetime]) { Add-JsonString $Sb $v.ToString("yyyy-MM-dd'T'HH:mm:ss.FFFFFFF", $script:Inv); return }
  if ($v -is [System.DateTimeOffset]) { Add-JsonString $Sb $v.ToString("yyyy-MM-dd'T'HH:mm:ss.FFFFFFFzzz", $script:Inv); return }
  if ($v -is [timespan]) { Add-JsonString $Sb $v.ToString('c', $script:Inv); return }
  if ($v -is [guid]) { Add-JsonString $Sb $v.ToString('D'); return }
  if ($v -is [byte[]]) { [void]$Sb.Append('null'); return }
  Add-JsonString $Sb ([System.Convert]::ToString($v, $script:Inv))
}

# ---- talking to BPMSquare -----------------------------------------------------------------------------------------------------------------

function ConvertTo-GzipBytes([string]$Text) {
  $raw = $script:Utf8.GetBytes($Text)
  $ms = New-Object System.IO.MemoryStream
  $gz = New-Object System.IO.Compression.GZipStream($ms, [System.IO.Compression.CompressionMode]::Compress, $true)
  $gz.Write($raw, 0, $raw.Length)
  $gz.Close()
  $bytes = $ms.ToArray()
  $ms.Dispose()
  return ,$bytes
}

function Read-ResponseText($Response) {
  $stream = $Response.GetResponseStream()
  $reader = New-Object System.IO.StreamReader($stream, $script:Utf8)
  try { return $reader.ReadToEnd() } finally { $reader.Close() }
}

function Send-Request([string]$Uri, [byte[]]$Body) {
  $req = [System.Net.HttpWebRequest][System.Net.WebRequest]::Create($Uri)
  $req.Method = 'POST'
  $req.ContentType = 'application/json; charset=utf-8'
  $req.UserAgent = 'BPMSquare-Bridge/' + $script:BridgeVersion
  $req.Headers.Add('Authorization', 'Bearer ' + $script:AuthToken)
  $req.Headers.Add('Content-Encoding', 'gzip')
  $req.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
  $req.Timeout = 120000
  $req.ReadWriteTimeout = 120000
  $req.KeepAlive = $true
  $req.ServicePoint.Expect100Continue = $false
  $req.AllowAutoRedirect = $false
  if ($req.RequestUri.Host -eq '127.0.0.1') { $req.Proxy = $null }
  else {
    $proxy = [System.Net.WebRequest]::GetSystemWebProxy()
    $proxy.Credentials = [System.Net.CredentialCache]::DefaultCredentials
    $req.Proxy = $proxy
  }
  $req.ContentLength = $Body.Length
  $response = $null
  try {
    $out = $req.GetRequestStream()
    $out.Write($Body, 0, $Body.Length)
    $out.Close()
    $response = $req.GetResponse()
  }
  catch {
    $inner = $_.Exception
    if ($null -ne $inner.InnerException) { $inner = $inner.InnerException }
    $status = 0
    $detail = ''
    if ($inner -is [System.Net.WebException] -and $null -ne $inner.Response) {
      $status = [int]$inner.Response.StatusCode
      try { $detail = Read-ResponseText $inner.Response } catch { $detail = '' }
      $inner.Response.Close()
    }
    $text = Hide-Secrets ($inner.Message + ' ' + $detail)
    $fail = New-Object System.Exception(('BPMSquare did not accept the request (' + $status + '): ' + $text.Trim()))
    if ($status -in 401, 403, 404, 410) {
      $fail = New-Object System.Exception(('BPMSquare refused this token (' + $status + '). It may be revoked, mistyped, or the project is closed. ' + $text.Trim()))
      $fail.Data['stop'] = $true
      $fail.Data['retry'] = $false
    }
    elseif ($status -ge 400 -and $status -lt 500 -and $status -ne 408 -and $status -ne 429) { $fail.Data['retry'] = $false }
    throw $fail
  }
  try {
    $text = Read-ResponseText $response
    if ([string]::IsNullOrWhiteSpace($text)) { return $null }
    return ($text | ConvertFrom-Json)
  }
  finally { $response.Close() }
}

# Sends one JSON body; retries the same body when the network or the server fails.
function Invoke-Api([string]$Path, [string]$Json) {
  $body = ConvertTo-GzipBytes $Json
  $uri = $script:BaseUrl + '/api/migration/' + $Path
  $attempt = 0
  while ($true) {
    try { return (Send-Request $uri $body) }
    catch {
      $ex = $_.Exception
      $ex.Data['api'] = $true
      if ($ex.Data['retry'] -eq $false -or $attempt -ge $script:RetrySeconds.Count) { throw $ex }
      Write-Status ('no answer from BPMSquare, trying again in ' + $script:RetrySeconds[$attempt] + ' s')
      Start-Sleep -Seconds $script:RetrySeconds[$attempt]
      $attempt++
    }
  }
}

function Send-Hello {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('{"version":')
  Add-JsonString $sb $script:BridgeVersion
  [void]$sb.Append(',"machine":')
  Add-JsonString $sb ([string]$env:COMPUTERNAME)
  [void]$sb.Append('}')
  [void](Invoke-Api 'bridge/hello' $sb.ToString())
}

function Send-Chunk([string]$JobId, [int]$Seq, [string]$ColumnsJson, [string]$RowsJson, [bool]$Done, [string]$ErrorText) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('{"job":')
  Add-JsonString $sb $JobId
  [void]$sb.Append(',"seq":').Append($Seq).Append(',"columns":').Append($ColumnsJson).Append(',"rows":[').Append($RowsJson).Append('],"done":')
  if ($Done) { [void]$sb.Append('true') } else { [void]$sb.Append('false') }
  if ($ErrorText) { [void]$sb.Append(',"error":'); Add-JsonString $sb $ErrorText }
  [void]$sb.Append('}')
  $script:Seq = $Seq
  [void](Invoke-Api 'bridge/rows' $sb.ToString())
}

# ---- reading the old database -------------------------------------------------------------------------------------------------------------

function Open-Source {
  $b = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
  $b.DataSource = $script:SqlServer
  $b.InitialCatalog = $script:SqlDatabase
  $b.ApplicationName = 'BPMSquare Migration Bridge'
  $b.ApplicationIntent = [System.Data.SqlClient.ApplicationIntent]::ReadOnly
  $b.ConnectTimeout = 30
  if ($null -eq $script:Credential) { $b.IntegratedSecurity = $true }
  if ($null -eq $script:Credential) { $conn = New-Object System.Data.SqlClient.SqlConnection($b.ConnectionString) }
  else { $conn = New-Object System.Data.SqlClient.SqlConnection($b.ConnectionString, $script:Credential) }
  $conn.Open()
  $cmd = $conn.CreateCommand()
  $cmd.CommandText = 'SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED'
  [void]$cmd.ExecuteNonQuery()
  $cmd.Dispose()
  return $conn
}

function Get-Source {
  if ($null -eq $script:Conn -or $script:Conn.State -ne 'Open') {
    if ($null -ne $script:Conn) { try { $script:Conn.Dispose() } catch { $null = $_ } }
    $script:Conn = Open-Source
  }
  return $script:Conn
}

function New-SqlReader($Conn, [string]$Sql) {
  $cmd = $Conn.CreateCommand()
  $cmd.CommandText = $Sql
  $cmd.CommandTimeout = $script:CommandTimeoutSeconds
  # the comma matters: without it PowerShell unrolls the reader into its records
  return ,$cmd.ExecuteReader()
}

# Streams the rows of a reader in chunks of $Chunk rows (and never above about 2 MB of JSON). The last chunk carries done = true.
function Send-Stream($Reader, [string]$JobId, [int]$Chunk) {
  $n = $Reader.FieldCount
  $cols = New-Object System.Text.StringBuilder
  [void]$cols.Append('[')
  for ($i = 0; $i -lt $n; $i++) {
    if ($i -gt 0) { [void]$cols.Append(',') }
    Add-JsonString $cols ([string]$Reader.GetName($i))
  }
  [void]$cols.Append(']')
  $colsJson = $cols.ToString()
  $vals = New-Object object[] $n
  $rows = New-Object System.Text.StringBuilder
  $count = 0
  $total = 0
  $sentDone = $false
  $more = $Reader.Read()
  while ($more) {
    [void]$Reader.GetValues($vals)
    if ($count -gt 0) { [void]$rows.Append(',') }
    [void]$rows.Append('[')
    for ($k = 0; $k -lt $n; $k++) {
      if ($k -gt 0) { [void]$rows.Append(',') }
      $v = $vals[$k]
      if ($null -eq $v -or $v -is [System.DBNull]) { [void]$rows.Append('null') }
      elseif ($v -is [string]) { Add-JsonString $rows $v }
      elseif ($v -is [int]) { [void]$rows.Append($v.ToString($script:Inv)) }
      else { Add-JsonValue $rows $v }
    }
    [void]$rows.Append(']')
    $count++
    $total++
    $more = $Reader.Read()
    if ($count -ge $Chunk -or $rows.Length -ge $script:MaxChunkChars) {
      Send-Chunk $JobId ($script:Seq + 1) $colsJson $rows.ToString() (-not $more) ''
      if (-not $more) { $sentDone = $true }
      [void]$rows.Clear()
      $count = 0
    }
  }
  if (-not $sentDone) { Send-Chunk $JobId ($script:Seq + 1) $colsJson $rows.ToString() $true '' }
  return $total
}

function Send-JobError([string]$JobId, [string]$Message) {
  Send-Chunk $JobId ($script:Seq + 1) '[]' '' $true (Hide-Secrets $Message)
}

function Invoke-Job($Job) {
  $id = [string]$Job.id
  $short = $id
  if ($short.Length -gt 8) { $short = $short.Substring(0, 8) }
  $chunk = 5000
  if ($null -ne $Job.chunk) { $chunk = [int]$Job.chunk }
  if ($chunk -lt 1) { $chunk = 1 }
  if ($chunk -gt 100000) { $chunk = 100000 }
  $script:Seq = 0
  $why = Test-SelectOnly ([string]$Job.sql)
  if ($why) {
    Write-Line ('job ' + $short + ': refused, ' + $why) 'Yellow'
    try { Send-JobError $id ('Refused by the bridge: ' + $why) } catch { Write-Line ('could not report the refusal: ' + (Hide-Secrets $_.Exception.Message)) 'Red' }
    return
  }
  Write-Status ('job ' + $short + ': reading')
  $reader = $null
  try {
    $conn = Get-Source
    $reader = New-SqlReader $conn ([string]$Job.sql)
    $total = Send-Stream $reader $id $chunk
    Write-Line ('job ' + $short + ': ' + $total.ToString('N0', $script:Inv) + ' rows sent') $null
  }
  catch {
    $ex = $_.Exception
    if ($ex.Data['api'] -eq $true) {
      Write-Line ('job ' + $short + ': could not send rows, ' + (Hide-Secrets $ex.Message)) 'Red'
      if ($ex.Data['stop'] -eq $true) { throw $ex }
    }
    else {
      $message = $ex.Message
      if ($null -ne $ex.InnerException) { $message = $message + ' ' + $ex.InnerException.Message }
      Write-Line ('job ' + $short + ': database error, ' + (Hide-Secrets $message)) 'Yellow'
      try { Send-JobError $id $message } catch { Write-Line ('could not report the error: ' + (Hide-Secrets $_.Exception.Message)) 'Red' }
    }
  }
  finally {
    if ($null -ne $reader) { try { $reader.Dispose() } catch { $null = $_ } }
  }
}

# ---- the loop -----------------------------------------------------------------------------------------------------------------------------

function Start-Bridge {
  Send-Hello
  Write-Line 'connected, waiting for work (Ctrl+C stops)' 'Green'
  while ($true) {
    $next = $null
    try { $next = Invoke-Api 'bridge/next' '{}' }
    catch {
      if ($_.Exception.Data['stop'] -eq $true) { throw }
      Write-Line ('BPMSquare cannot be reached: ' + (Hide-Secrets $_.Exception.Message)) 'Yellow'
      if ($script:ExitWhenIdle) { return }
      Start-Sleep -Seconds $script:IdlePauseSeconds
      continue
    }
    if ($null -ne $next -and $null -ne $next.job) { Invoke-Job $next.job; continue }
    if ($script:ExitWhenIdle) { return }
    $wait = 5
    if ($null -ne $next -and $null -ne $next.wait) { $wait = [int]$next.wait }
    if ($wait -lt 1) { $wait = 1 }
    if ($wait -gt 300) { $wait = 300 }
    for ($s = 0; $s -lt $wait; $s++) {
      Write-Status ('waiting for work' + ('.' * (($s % 3) + 1)))
      Start-Sleep -Seconds 1
    }
  }
}

function Test-BridgeSetup {
  $ok = $true
  try {
    $conn = Open-Source
    $cmd = $conn.CreateCommand()
    $cmd.CommandText = 'SELECT DB_NAME()'
    $name = [string]$cmd.ExecuteScalar()
    $conn.Dispose()
    Write-Host ('  Database   OK  (' + $script:SqlServer + ', ' + $name + ', read only)') -ForegroundColor Green
  }
  catch {
    $ok = $false
    Write-Host ('  Database   FAILED  ' + (Hide-Secrets $_.Exception.Message)) -ForegroundColor Red
  }
  try {
    Send-Hello
    Write-Host ('  BPMSquare  OK  (' + $script:BaseUrl + ')') -ForegroundColor Green
  }
  catch {
    $ok = $false
    Write-Host ('  BPMSquare  FAILED  ' + (Hide-Secrets $_.Exception.Message)) -ForegroundColor Red
  }
  return $ok
}

function Test-BridgeUrl([string]$Url) {
  return ($Url -match '^https://[A-Za-z0-9.-]+(:[0-9]+)?$' -or $Url -match '^http://127\.0\.0\.1(:[0-9]+)?$')
}

function Start-BridgeMain {
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
  if (-not (Test-BridgeUrl $script:BaseUrl)) { Write-Host 'The BPMSquare address in this program is not a plain https address. Download the program again.' -ForegroundColor Red; exit 1 }
  Write-Host ''
  Write-Host 'BPMSquare migration bridge' -ForegroundColor Cyan
  Write-Host '  Read only. It runs SELECT statements only and sends the rows to BPMSquare.'
  if (-not $Server) { $Server = Read-Host -Prompt 'SQL Server (for example SQLSRV01 or SQLSRV01\AX)' }
  if (-not $Database) { $Database = Read-Host -Prompt 'Database' }
  if (-not $Token) { $Token = Read-Secret 'Token (shown once in BPMSquare, hidden while you type)' }
  if (-not $Server -or -not $Database -or -not $Token) { Write-Host 'Server, database and token are all needed.' -ForegroundColor Red; exit 1 }
  $script:SqlServer = $Server.Trim()
  $script:SqlDatabase = $Database.Trim()
  $script:AuthToken = $Token.Trim()
  $Token = $null
  if (-not $script:AuthToken.StartsWith('mig_')) { Write-Host 'That does not look like a bridge token (it starts with mig_).' -ForegroundColor Red; exit 1 }
  if ($SqlUser) {
    $secure = Read-Host -Prompt ('Password for SQL login ' + $SqlUser) -AsSecureString
    $secure.MakeReadOnly()
    $script:Credential = New-Object System.Data.SqlClient.SqlCredential($SqlUser, $secure)
    $login = 'SQL login ' + $SqlUser
  }
  else { $login = 'Windows sign-in as ' + [System.Security.Principal.WindowsIdentity]::GetCurrent().Name }
  Write-Host ('  Database   ' + $script:SqlServer + ' / ' + $script:SqlDatabase + '  (' + $login + ')')
  Write-Host ('  BPMSquare  ' + $script:BaseUrl)
  Write-Host ''
  if ($Check) {
    $ok = Test-BridgeSetup
    if ($ok) { Write-Host 'Both connections work.' -ForegroundColor Green; exit 0 }
    Write-Host 'Fix the failed connection above and run the check again.' -ForegroundColor Red
    exit 1
  }
  try {
    Start-Bridge
  }
  catch {
    Write-Host ''
    Write-Host ('Stopped: ' + (Hide-Secrets $_.Exception.Message)) -ForegroundColor Red
    exit 1
  }
  finally {
    if ($null -ne $script:Conn) { try { $script:Conn.Dispose() } catch { $null = $_ } }
    Write-Host ''
  }
}

# Dot-sourcing this file (. .\file.ps1) only loads the functions; running it starts the bridge.
if ($MyInvocation.InvocationName -ne '.') { Start-BridgeMain }
`;
