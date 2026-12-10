param([switch]$NoShortcut)
$ErrorActionPreference = 'Stop'
$source = $PSScriptRoot
$destination = Join-Path $env:LOCALAPPDATA 'Programs\Cheese Quesadilla'
$manifest = Get-Content -LiteralPath (Join-Path $source 'manifest.json') -Raw | ConvertFrom-Json
foreach ($file in $manifest.files) {
    $inputFile = Join-Path $source $file.path
    $stream = [IO.File]::OpenRead($inputFile)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $checksum = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() } finally { $stream.Dispose(); $sha.Dispose() }
    if ($checksum -ne $file.sha256) { throw "Package verification failed: $($file.path)" }
}
New-Item -ItemType Directory -Path $destination -Force | Out-Null
foreach ($file in $manifest.files) {
    $target = [IO.Path]::GetFullPath((Join-Path $destination $file.path))
    if (!$target.StartsWith([IO.Path]::GetFullPath($destination) + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid package path' }
    New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $source $file.path) -Destination $target -Force
}
Copy-Item -LiteralPath (Join-Path $source 'manifest.json') -Destination $destination -Force
if (!$NoShortcut) {
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'Cheese Quesadilla.lnk'))
$shortcut.TargetPath = Join-Path $destination 'cheese-quesadilla.exe'
$shortcut.WorkingDirectory = $destination
$shortcut.IconLocation = (Join-Path $destination 'app.ico') + ',0'
$shortcut.Save()
}
Write-Host "Installed to $destination. Open Cheese Quesadilla from Start."
