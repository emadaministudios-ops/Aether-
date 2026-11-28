# Aether Deployment Script
# This script creates a Desktop shortcut for Aether pointing to the project directory.

$desktopPath = [Environment]::GetFolderPath('Desktop')
$projectPath = 'c:\Users\emada\Documents\trae_projects\Aether'

$launcherSource = Join-Path $projectPath 'AetherLauncher.bat'
$iconSource = Join-Path $projectPath 'aether_icon.ico'

Write-Host '--- Aether Desktop Deployment ---' -ForegroundColor Cyan

# Ensure shortcut target exists
if (-not (Test-Path $launcherSource)) {
    Write-Host "[ERROR] Could not find AetherLauncher.bat in $projectPath" -ForegroundColor Red
    return
}

# Create Shortcut on Desktop
Write-Host 'Creating Launch Aether Shortcut...' -ForegroundColor Cyan
$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut((Join-Path $desktopPath 'Launch Aether.lnk'))
$Shortcut.TargetPath = $launcherSource
$Shortcut.WorkingDirectory = $projectPath

if (Test-Path $iconSource) {
    $Shortcut.IconLocation = $iconSource
} else {
    $Shortcut.IconLocation = 'shell32.dll,24'
}

$Shortcut.Description = 'Launch Aether Executive Intelligence System'
$Shortcut.Save()

Write-Host 'Shortcut created successfully' -ForegroundColor Green
Write-Host 'Aether is ready' -ForegroundColor Cyan
