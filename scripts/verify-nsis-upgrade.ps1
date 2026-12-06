[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string] $ArtifactDirectory,

    [Parameter(Mandatory)]
    [string] $ReportPath,

    [ValidateSet('1.3.4', '2.0.0')]
    [string] $BaselineVersion = '1.3.4'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (
    -not $IsWindows -or -not [Environment]::Is64BitProcess -or
    $env:GITHUB_ACTIONS -cne 'true' -or
    $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:RUNNER_OS -cne 'Windows' -or
    $env:RUNNER_ARCH -cne 'X64' -or
    $env:GITHUB_RUN_ID -notmatch '^\d+$' -or
    $env:GITHUB_SHA -notmatch '^[a-f0-9]{40}$'
) {
    throw 'The installer upgrade check requires a fresh x64 GitHub-hosted Windows runner.'
}

$oldVersion = $BaselineVersion
$knownBaselineHashes = @{
    '1.3.4' = '49ea9aa220ea06929e09b3af764729e1aa475618c217c868f7620ae3f6e798ca'
    '2.0.0' = 'bf7d478a11665435e4e4de4db8dfb2c8d772b00bc4a46620988067e26572be12'
}
$oldSha256 = $knownBaselineHashes[$oldVersion]
$oldUrl = "https://github.com/jutsu-dev/UnixGramDesktop/releases/download/v$oldVersion/UnixGram-Desktop-$oldVersion-x64-setup.exe"
$productName = 'UnixGram Desktop'
$publisher = 'UnixGram History Community'
$bundleId = 'com.unixgram.desktop.community'
$binaryName = 'unixgram-desktop.exe'
$uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$productName"
$installKey = "HKCU:\Software\$publisher\$productName"
$localRoot = Join-Path $env:LOCALAPPDATA $bundleId
$roamingRoot = Join-Path $env:APPDATA $bundleId
$installRoot = Join-Path $env:LOCALAPPDATA $productName

function Assert-Equal($Actual, $Expected, [string] $Description) {
    if ($Actual -ne $Expected) {
        throw "$Description did not match. Expected '$Expected', got '$Actual'."
    }
}

function Assert-FileHash([string] $Path, [string] $Expected, [string] $Description) {
    Assert-Equal (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash $Expected $Description
}

function Install-Bundle([string] $Path, [string[]] $Switches, [string] $Description) {
    Write-Output $Description
    $process = Start-Process -FilePath $Path -ArgumentList $Switches -WindowStyle Hidden -Wait -PassThru
    Assert-Equal $process.ExitCode 0 "$Description exit code"
}

function Assert-Installed([string] $Version) {
    $metadata = Get-ItemProperty -LiteralPath $uninstallKey
    $registeredRoot = $metadata.InstallLocation.Trim('"')
    $registeredUninstaller = $metadata.UninstallString.Trim('"')
    Assert-Equal $metadata.DisplayName $productName 'Uninstall display name'
    Assert-Equal $metadata.Publisher $publisher 'Uninstall publisher'
    Assert-Equal $metadata.DisplayVersion $Version 'Uninstall display version'
    Assert-Equal $metadata.MainBinaryName $binaryName 'Registered executable name'
    Assert-Equal $registeredRoot $installRoot 'Uninstall install location'
    Assert-Equal (Get-Item -LiteralPath $installKey).GetValue('') $installRoot 'Publisher install location'
    Assert-Equal $registeredUninstaller (Join-Path $installRoot 'uninstall.exe') 'Registered uninstaller path'
    if (-not (Test-Path -LiteralPath $registeredUninstaller -PathType Leaf)) {
        throw 'Registered uninstaller is missing.'
    }

    $binary = Get-Item -LiteralPath (Join-Path $installRoot $binaryName)
    Assert-Equal $binary.VersionInfo.ProductVersion $Version 'Installed executable product version'
    Write-Output "Registry and installed executable agree on version $Version."
}

foreach ($path in @($uninstallKey, $installKey, $localRoot, $roamingRoot, $installRoot)) {
    if (Test-Path -LiteralPath $path) {
        throw 'Upgrade requires an unused product registry and profile before the initial install.'
    }
}

$artifactPath = (Resolve-Path -LiteralPath $ArtifactDirectory).Path
$candidateInstaller = Join-Path $artifactPath 'candidate.exe'
$candidate = Get-Content -Raw -LiteralPath (Join-Path $artifactPath 'candidate.json') | ConvertFrom-Json
Assert-Equal $candidate.commit $env:GITHUB_SHA 'Candidate build commit'
Assert-Equal ([string] $candidate.runId) $env:GITHUB_RUN_ID 'Candidate workflow run'
if ($candidate.version -notmatch '^\d+\.\d+\.\d+$' -or [version] $candidate.version -le [version] $oldVersion) {
    throw 'Candidate version must be newer than the published baseline.'
}
if ($candidate.sha256 -notmatch '^[a-fA-F0-9]{64}$') {
    throw 'Candidate installer hash is invalid.'
}
Assert-FileHash $candidateInstaller $candidate.sha256 'Candidate installer SHA-256'
Assert-Equal (Get-Item -LiteralPath $candidateInstaller).VersionInfo.ProductVersion $candidate.version 'Candidate installer product version'

$oldInstaller = Join-Path $env:RUNNER_TEMP "UnixGram-Desktop-$oldVersion-x64-setup.exe"
Invoke-WebRequest -Uri $oldUrl -OutFile $oldInstaller -TimeoutSec 120
Assert-FileHash $oldInstaller $oldSha256 "Published $oldVersion SHA-256"
Install-Bundle $oldInstaller @('/S', '/NS') "Install published $oldVersion silently"
Assert-Installed $oldVersion

$profileFolders = @(
    (Join-Path $localRoot 'EBWebView\Default')
    (Join-Path $roamingRoot 'account-profiles\account-2\EBWebView\Default')
    (Join-Path $roamingRoot 'account-profiles\account-3\EBWebView\Default')
)
$preferences = Join-Path $roamingRoot 'client-preferences.json'
$fixtureHashes = @{}
for ($slot = 1; $slot -le $profileFolders.Count; $slot++) {
    $folder = $profileFolders[$slot - 1]
    [void] (New-Item -ItemType Directory -Path $folder -Force)
    $marker = Join-Path $folder 'unixgram-upgrade-fixture.txt'
    Set-Content -LiteralPath $marker -Value "Synthetic slot $slot, GitHub run $env:GITHUB_RUN_ID" -Encoding utf8 -NoNewline
    $fixtureHashes[$marker] = (Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash
}
# Preserve synthetic account slots and settings written before 2.1.
$fixturePreferences = [ordered] @{
    theme = 'midnight'
    zoom = 1.2
    liquidGlass = $true
    discordPresence = $false
    activeAccount = 3
    accounts = @(
        @{ id = 1; label = 'Synthetic main' }
        @{ id = 2; label = 'Synthetic second' }
        @{ id = 3; label = 'Synthetic third' }
    )
}
if ($oldVersion -eq '2.0.0') {
    $fixturePreferences.shortcutOverrides = @{ settings = 'Ctrl+Shift+F8' }
    $fixturePreferences.quietHoursEnabled = $true
}
$fixturePreferences | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $preferences -Encoding utf8
$fixtureHashes[$preferences] = (Get-FileHash -LiteralPath $preferences -Algorithm SHA256).Hash
# Users of 2.0.0 start the installer directly. Retain the separate NSIS
# updater-mode case for 1.3.4 to cover both ways of replacing the files.
$upgradeSwitches = if ($oldVersion -eq '2.0.0') { @('/S', '/NS') } else { @('/S', '/UPDATE', '/NS') }
Install-Bundle $candidateInstaller $upgradeSwitches "Upgrade from $oldVersion silently"
Assert-Installed $candidate.version
foreach ($fixture in $fixtureHashes.GetEnumerator()) {
    Assert-FileHash $fixture.Key $fixture.Value 'Synthetic profile or preferences SHA-256 after upgrade'
}

[ordered] @{
    commit = $env:GITHUB_SHA
    runId = $env:GITHUB_RUN_ID
    runner = $env:RUNNER_ENVIRONMENT
    windowsVersion = [Environment]::OSVersion.Version.ToString()
    baselineVersion = $oldVersion
    baselineSha256 = $oldSha256
    candidateVersion = $candidate.version
    candidateSha256 = $candidate.sha256
    installationMode = 'currentUser'
    installerUpgradeSwitches = $upgradeSwitches
    installLocationUnchanged = $true
    uninstallRegistrationUpdated = $true
    installedBinaryVersionVerified = $true
    syntheticProfilesPreserved = $profileFolders.Count
    preferencesPreservedByteForByte = $true
    realAccountsUsed = $false
    webview2CookiesExercised = $false
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ReportPath -Encoding utf8
Write-Output 'Silent NSIS upgrade passed and all four fixture hashes are unchanged.'
