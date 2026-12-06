[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string] $ArtifactDirectory,

    [Parameter(Mandatory)]
    [string] $ReportPath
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

$oldVersion = '1.3.4'
$oldSha256 = '49ea9aa220ea06929e09b3af764729e1aa475618c217c868f7620ae3f6e798ca'
$oldUrl = 'https://github.com/jutsu-dev/UnixGramDesktop/releases/download/v1.3.4/UnixGram-Desktop-1.3.4-x64-setup.exe'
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

function Invoke-ClientProof([string] $Phase, [string] $Executable, [string] $Preferences) {
    $PSNativeCommandUseErrorActionPreference = $false
    try {
        & node (Join-Path $PSScriptRoot 'verify-nsis-webview.mjs') $Phase $Executable $Preferences | Out-Host
        $code = $LASTEXITCODE
        if ($code -ne 0) {
            Write-Warning "WebView2 $Phase exited with code $code."
        }
        return $code
    } catch {
        Write-Warning "WebView2 $Phase could not run: $($_.Exception.Message)"
        return -1
    }
}

function Test-Fixture([string] $Path, [string] $Sha256) {
    return (Test-Path -LiteralPath $Path -PathType Leaf) -and
        (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Sha256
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
Assert-Equal $candidate.commit '6e4f91bb522d203a0f24f11fe38b99d53e24b490' 'Candidate build commit'
Assert-Equal ([string] $candidate.runId) '47644040777' 'Candidate workflow run'
if ($candidate.version -notmatch '^\d+\.\d+\.\d+$' -or [version] $candidate.version -le [version] $oldVersion) {
    throw 'Candidate version must be newer than the published baseline.'
}
if ($candidate.sha256 -notmatch '^[a-fA-F0-9]{64}$') {
    throw 'Candidate installer hash is invalid.'
}
Assert-FileHash $candidateInstaller $candidate.sha256 'Candidate installer SHA-256'
Assert-Equal (Get-Item -LiteralPath $candidateInstaller).VersionInfo.ProductVersion $candidate.version 'Candidate installer product version'

$oldInstaller = Join-Path $env:RUNNER_TEMP 'UnixGram-Desktop-1.3.4-x64-setup.exe'
Invoke-WebRequest -Uri $oldUrl -OutFile $oldInstaller -TimeoutSec 120
Assert-FileHash $oldInstaller $oldSha256 'Published 1.3.4 SHA-256'
Install-Bundle $oldInstaller @('/S', '/NS') 'Install published 1.3.4 silently'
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
# Use the preferences schema from 1.3.4 and synthetic account slots.
[ordered] @{
    theme = 'midnight'
    zoom = 1.2
    liquidGlass = $true
    discordPresence = $false
    activeAccount = 1
    accounts = @(
        @{ id = 1; label = 'Synthetic main' }
        @{ id = 2; label = 'Synthetic second' }
        @{ id = 3; label = 'Synthetic third' }
    )
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $preferences -Encoding utf8
$fixtureHashes[$preferences] = (Get-FileHash -LiteralPath $preferences -Algorithm SHA256).Hash
$fixtureBytes = @{}
foreach ($fixture in $fixtureHashes.Keys) {
    $fixtureBytes[$fixture] = [IO.File]::ReadAllBytes($fixture)
}

$installedExe = Join-Path $installRoot $binaryName
$seedExitCode = Invoke-ClientProof 'seed' $installedExe $preferences
$seedPreservedFixtures = $true
foreach ($fixture in $fixtureHashes.GetEnumerator()) {
    if (-not (Test-Fixture $fixture.Key $fixture.Value)) {
        $seedPreservedFixtures = $false
        # Restore just the synthetic test files so the NSIS check still has its baseline.
        [void] (New-Item -ItemType Directory -Path (Split-Path -Parent $fixture.Key) -Force)
        [IO.File]::WriteAllBytes($fixture.Key, $fixtureBytes[$fixture.Key])
    }
}
if (-not $seedPreservedFixtures) {
    Write-Warning 'WebView2 seed changed the baseline fixture bytes. The exact synthetic files were restored for NSIS verification.'
}

# Tauri's NSIS update mode replaces application files in place and preserves app data.
Install-Bundle $candidateInstaller @('/S', '/UPDATE', '/NS') 'Upgrade the existing installation silently'
Assert-Installed $candidate.version
foreach ($fixture in $fixtureHashes.GetEnumerator()) {
    Assert-FileHash $fixture.Key $fixture.Value 'Synthetic profile or preferences SHA-256 after upgrade'
}

$verifyExitCode = Invoke-ClientProof 'verify' $installedExe $preferences
$verifyPreservedFixtures = $true
foreach ($fixture in $fixtureHashes.GetEnumerator()) {
    # Switching writes the 2.0 schema. The helper verifies the logical preferences.
    if ($fixture.Key -eq $preferences) { continue }
    if (-not (Test-Fixture $fixture.Key $fixture.Value)) {
        $verifyPreservedFixtures = $false
    }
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
    installerUpgradeSwitches = @('/S', '/UPDATE', '/NS')
    installLocationUnchanged = $true
    uninstallRegistrationUpdated = $true
    installedBinaryVersionVerified = $true
    syntheticProfilesPreserved = $profileFolders.Count
    preferencesPreservedByteForByte = $true
    realAccountsUsed = $false
    webview2 = [ordered] @{
        seedExitCode = $seedExitCode
        seedPreservedFixtures = $seedPreservedFixtures
        verifyExitCode = $verifyExitCode
        verifyPreservedFixtures = $verifyPreservedFixtures
        checkedCookieSlots = @(1)
        cookiesPreserved = $seedExitCode -eq 0 -and $verifyExitCode -eq 0
    }
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ReportPath -Encoding utf8
Write-Output 'Silent NSIS upgrade passed and all four fixture hashes are unchanged.'
if ($seedExitCode -ne 0 -or $verifyExitCode -ne 0 -or -not $seedPreservedFixtures -or -not $verifyPreservedFixtures) {
    throw 'The Windows installer upgrade passed, but the WebView2 session or app-state check failed. See the upgrade report and phase logs.'
}
