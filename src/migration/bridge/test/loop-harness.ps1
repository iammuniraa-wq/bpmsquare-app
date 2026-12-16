# Test helper: loads the bridge functions, replaces the two functions that touch SQL Server with a fake reader, and runs the real loop
# (Test-SelectOnly, JSON, chunking, gzip, retries, HttpWebRequest) against a local http server.
param([string]$Script, [string]$Token, [string]$Culture = 'de-DE')
$ErrorActionPreference = 'Stop'
$tok = $Token
[System.Threading.Thread]::CurrentThread.CurrentCulture = New-Object System.Globalization.CultureInfo($Culture)
. $Script
$script:AuthToken = $tok
$script:RetrySeconds = @(0, 0, 0)
$script:ExitWhenIdle = $true

# A fake connection, so that the real New-SqlReader of the program is what runs.
function Open-Source {
  $conn = New-Object psobject -Property @{ State = 'Open' }
  Add-Member -InputObject $conn -MemberType ScriptMethod -Name CreateCommand -Value {
    $cmd = New-Object psobject -Property @{ CommandText = ''; CommandTimeout = 0 }
    Add-Member -InputObject $cmd -MemberType ScriptMethod -Name ExecuteReader -Value { return ,(New-FakeReader $this.CommandText) }
    return $cmd
  }
  return $conn
}

function New-Table($Names, $Types) {
  $t = New-Object System.Data.DataTable
  for ($i = 0; $i -lt $Names.Count; $i++) { [void]$t.Columns.Add($Names[$i], $Types[$i]) }
  return ,$t
}

function New-FakeReader([string]$Sql) {
  if ($Sql -like "*'types'*") {
    $t = New-Table @('i', 'big', 'small', 'dec', 'dec2', 'f', 'nan', 'dt', 'dt2', 'dto', 'ts', 'g', 'b', 'bin', 's', 'n', 'c', 'neg') `
      @([int], [long], [long], [decimal], [decimal], [double], [double], [datetime], [datetime], [datetimeoffset], [timespan], [guid], [bool], [byte[]], [string], [string], [char], [decimal])
    $r = $t.NewRow()
    $r['i'] = 42; $r['big'] = [long]9007199254740993; $r['small'] = [long]123456789012
    $r['dec'] = [decimal]'1234.5000'; $r['dec2'] = [decimal]'12345678901234.567891'
    $r['f'] = [double]1.5; $r['nan'] = [double]::NaN
    $r['dt'] = [datetime]::new(2024, 3, 1, 23, 59, 59, 123)
    $r['dt2'] = [datetime]::new(1999, 12, 31)
    $r['dto'] = [datetimeoffset]::new([datetime]::new(2024, 3, 1, 10, 0, 0), [timespan]::new(5, 30, 0))
    $r['ts'] = [timespan]::new(13, 45, 10)
    $r['g'] = [guid]'3f2504e0-4f89-11d3-9a0c-0305e82c3301'
    $r['b'] = $true
    $r['bin'] = [byte[]](1, 2, 3)
    $r['s'] = 'a"b\c' + [char]9 + 'tab' + [char]10 + 'line ' + [char]0xE9 + ' ' + [char]::ConvertFromUtf32(0x1F600) + ' ' + [char]1
    $r['n'] = [System.DBNull]::Value
    $r['c'] = [char]'X'
    $r['neg'] = [decimal]'-0.0050'
    $t.Rows.Add($r)
    return ,$t.CreateDataReader()
  }
  if ($Sql -like "*'many'*") {
    $t = New-Table @('n') @([int])
    for ($i = 1; $i -le 7; $i++) { $r = $t.NewRow(); $r['n'] = $i; $t.Rows.Add($r) }
    return ,$t.CreateDataReader()
  }
  if ($Sql -like "*'big'*") {
    $t = New-Table @('s') @([string])
    for ($i = 1; $i -le 5; $i++) { $r = $t.NewRow(); $r['s'] = ('x' * 700000); $t.Rows.Add($r) }
    return ,$t.CreateDataReader()
  }
  if ($Sql -like "*'empty'*") {
    $t = New-Table @('a', 'b') @([int], [string])
    return ,$t.CreateDataReader()
  }
  if ($Sql -like "*'retry'*") {
    $t = New-Table @('n') @([int])
    $r = $t.NewRow(); $r['n'] = 1; $t.Rows.Add($r)
    return ,$t.CreateDataReader()
  }
  if ($Sql -like "*'boom'*") { throw (New-Object System.Exception("Invalid object name 'Missing'. token=$($script:AuthToken)")) }
  if ($Sql -like "*'midboom'*") {
    $state = @{ n = 0 }
    $reader = New-Object psobject
    Add-Member -InputObject $reader -MemberType NoteProperty -Name FieldCount -Value 1
    Add-Member -InputObject $reader -MemberType NoteProperty -Name State -Value $state
    Add-Member -InputObject $reader -MemberType ScriptMethod -Name GetName -Value { param($i) 'n' }
    Add-Member -InputObject $reader -MemberType ScriptMethod -Name Read -Value {
      $this.State.n++
      if ($this.State.n -gt 2) { throw (New-Object System.Exception('Lock request time out period exceeded.')) }
      return $true
    }
    Add-Member -InputObject $reader -MemberType ScriptMethod -Name GetValues -Value { param($vals) $vals[0] = $this.State.n; return 1 }
    Add-Member -InputObject $reader -MemberType ScriptMethod -Name Dispose -Value { }
    return ,$reader
  }
  throw (New-Object System.Exception('unexpected statement in the test: ' + $Sql))
}

try {
  Start-Bridge
  Write-Output 'RESULT:ok'
}
catch {
  Write-Output ('RESULT:stop ' + (Hide-Secrets $_.Exception.Message))
}
