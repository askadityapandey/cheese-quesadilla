$ErrorActionPreference = 'Stop'
$destination = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs\Cheese Quesadilla'))
if (![String]::Equals([IO.Path]::GetFullPath($PSScriptRoot), $destination, [StringComparison]::OrdinalIgnoreCase)) { throw 'Run Uninstall.ps1 from the installed app folder.' }
$manifest = Get-Content -LiteralPath (Join-Path $destination 'manifest.json') -Raw | ConvertFrom-Json
foreach ($file in $manifest.files) {
    $target = [IO.Path]::GetFullPath((Join-Path $destination $file.path))
    if (!$target.StartsWith($destination + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid package path' }
    if (Test-Path -LiteralPath $target -PathType Leaf) { Remove-Item -LiteralPath $target -Force }
}
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Cheese Quesadilla.lnk'
if (Test-Path -LiteralPath $shortcut) {
    $shell = New-Object -ComObject WScript.Shell
    $entry = $shell.CreateShortcut($shortcut)
    if ([String]::Equals($entry.TargetPath, (Join-Path $destination 'cheese-quesadilla.exe'), [StringComparison]::OrdinalIgnoreCase)) { Remove-Item -LiteralPath $shortcut }
}
Remove-Item -LiteralPath (Join-Path $destination 'manifest.json')
Write-Host 'Application files removed. Projects, settings and recovery drafts were retained.'
