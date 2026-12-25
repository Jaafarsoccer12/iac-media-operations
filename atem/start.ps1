$bridgeNode = Join-Path $env:LOCALAPPDATA 'IAC-DLZ\node.exe'
Set-Location -LiteralPath $PSScriptRoot
& $bridgeNode (Join-Path $PSScriptRoot 'bridge.mjs')
