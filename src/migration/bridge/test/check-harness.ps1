# Test helper: loads the bridge functions and runs the statement check over a list of statements.
param([string]$Script, [string]$Cases)
$ErrorActionPreference = 'Stop'
. $Script
$list = [System.IO.File]::ReadAllText($Cases, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$out = @()
foreach ($sql in $list) { $out += [pscustomobject]@{ sql = [string]$sql; why = (Test-SelectOnly ([string]$sql)) } }
ConvertTo-Json -InputObject $out -Compress -Depth 4
