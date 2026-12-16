# Test helper: parses a script with the PowerShell parser and prints PARSED, or every syntax error.
param([string]$Script)
$errors = $null
$tokens = $null
[void][System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$tokens, [ref]$errors)
if ($errors.Count -gt 0) { foreach ($e in $errors) { $e.Message + ' @line ' + $e.Extent.StartLineNumber }; exit 1 }
'PARSED'
