<#
.SYNOPSIS
  Install the IG5 engine runtime from the pinned sources in ig5-runtime.json.

.DESCRIPTION
  This package ships the IG5 data lanes only. The engine lanes (decompile,
  funcs, strings, open, dbg) need a separate runtime pack that stays out of the
  repository, so this script fetches one, verifies it against a pinned SHA-256,
  and drops it where the server's discovery already looks.

  Sources are tried in manifest order: the primary repository first, then the
  mirror. A source with no pinned digest is reported and skipped, never
  downloaded.

  With -DryRun, each source is resolved against the GitHub Releases API and the
  plan is printed. Nothing is downloaded.

.PARAMETER DryRun
  Resolve sources and print the plan without downloading.

.PARAMETER Source
  Only consider this source id from the manifest.

.PARAMETER Destination
  Runtime root to install into. Defaults to the manifest's default destination.

.PARAMETER Force
  Replace an existing runtime at the destination.

.EXAMPLE
  .\install-ig5-runtime.ps1 -DryRun
.EXAMPLE
  .\install-ig5-runtime.ps1
#>
[CmdletBinding()]
param(
    [switch]$DryRun,
    [string]$Source,
    [string]$Destination,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$manifestPath = Join-Path $PSScriptRoot 'ig5-runtime.json'
$apiHeaders = @{ 'User-Agent' = 'dsh-plugin-redteam-chain'; 'Accept' = 'application/vnd.github+json' }
$scratch = Join-Path ([IO.Path]::GetTempPath()) ("ig5-runtime-" + [Guid]::NewGuid().ToString('n').Substring(0, 12))

function Write-Step { param([string]$Text) Write-Host "  $Text" }
function Resolve-Home { param([string]$Path) return [Environment]::ExpandEnvironmentVariables($Path) }

if (-not (Test-Path -LiteralPath $manifestPath)) { throw "manifest not found: $manifestPath" }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json

if ([string]::IsNullOrWhiteSpace($Destination)) { $Destination = Resolve-Home $manifest.destination.default }
$sources = @($manifest.sources)
if ($PSBoundParameters.ContainsKey('Source')) {
    $sources = @($sources | Where-Object { $_.id -eq $Source })
    if ($sources.Count -eq 0) { throw "no source with id '$Source' in the manifest" }
}

Write-Host "IG5 engine runtime"
Write-Host "  destination: $Destination"
Write-Host "  sources:     $($sources.id -join ' -> ')"
Write-Host ''

function Get-ReleaseAsset {
    <# Resolve one source to a download URL plus the digest the manifest pins. #>
    param($Entry)
    $repo = [string]$Entry.repository
    $release = [string]$Entry.release
    $endpoint = if ($release -eq 'latest' -or [string]::IsNullOrWhiteSpace($release)) {
        "https://api.github.com/repos/$repo/releases/latest"
    } else {
        "https://api.github.com/repos/$repo/releases/tags/$release"
    }
    try {
        $payload = Invoke-RestMethod -Uri $endpoint -Headers $apiHeaders -UseBasicParsing
    } catch {
        if ($null -eq $Entry.assetSha256) {
            return [pscustomobject]@{ id = $Entry.id; state = 'unpinned'; detail = 'no release assets and no pinned digest'; asset = $null }
        }
        return [pscustomobject]@{ id = $Entry.id; state = 'unreachable'; detail = $_.Exception.Message; asset = $null }
    }
    if ($null -eq $payload -or -not $payload.assets) {
        return [pscustomobject]@{ id = $Entry.id; state = 'empty'; detail = 'release carries no assets'; asset = $null }
    }
    $wanted = if ([string]::IsNullOrWhiteSpace([string]$Entry.assetName)) {
        @($payload.assets | Where-Object { $_.name -match '^IG5-.*-Windows-x64.*\.zip$' })
    } else {
        @($payload.assets | Where-Object { $_.name -eq $Entry.assetName })
    }
    if ($wanted.Count -eq 0) {
        return [pscustomobject]@{ id = $Entry.id; state = 'missing-asset'; detail = "no asset matching '$([string]$Entry.assetName)' in $(if ($release) { $release } else { 'latest' })"; asset = $null }
    }
    $asset = $wanted[0]
    if ($null -eq $Entry.assetSha256) {
        return [pscustomobject]@{ id = $Entry.id; state = 'unpinned'; detail = "$($asset.name) found but no pinned digest to verify it"; asset = $asset }
    }
    if ($null -ne $Entry.assetBytes -and [long]$asset.size -ne [long]$Entry.assetBytes) {
        return [pscustomobject]@{ id = $Entry.id; state = 'size-mismatch'; detail = "asset is $($asset.size) B, manifest pins $($Entry.assetBytes) B"; asset = $asset }
    }
    return [pscustomobject]@{ id = $Entry.id; state = 'ready'; detail = $asset.name; asset = $asset }
}

function Expand-RuntimePack {
    <# Extract the archive and return the directory holding ghidra/runtime.json. #>
    param([string]$Archive)
    $expanded = Join-Path $scratch 'expanded'
    New-Item -ItemType Directory -Force -Path $expanded | Out-Null
    Expand-Archive -LiteralPath $Archive -DestinationPath $expanded -Force
    $config = Get-ChildItem -LiteralPath $expanded -Recurse -File -Filter 'runtime.json' |
        Where-Object { $_.Directory.Name -eq 'ghidra' } | Select-Object -First 1
    if ($null -eq $config) { throw 'archive carries no ghidra/runtime.json' }
    return $config.Directory.Parent.FullName
}

New-Item -ItemType Directory -Force -Path $scratch | Out-Null
try {
    $chosen = $null
    foreach ($entry in $sources) {
        $plan = Get-ReleaseAsset $entry
        switch ($plan.state) {
            'ready' {
                Write-Step "[$($plan.id)] $($plan.detail) — digest pinned, size matches"
                if ($null -eq $chosen) { $chosen = [pscustomobject]@{ entry = $entry; plan = $plan } }
            }
            default {
                Write-Step "[$($plan.id)] skipped: $($plan.detail)"
            }
        }
    }
    Write-Host ''
    if ($null -eq $chosen) {
        throw 'no source offers a verifiable pack; nothing was installed'
    }
    $entry = $chosen.entry
    $asset = $chosen.plan.asset
    Write-Step "source: $($entry.repository) $($entry.release) -> $($asset.name)"

    if ($DryRun) {
        Write-Step 'dry run: stopping before the download'
        Write-Host ''
        Write-Host 'Would install into' $Destination
        return
    }

    $archive = Join-Path $scratch $asset.name
    Write-Step "downloading $([math]::Round($asset.size / 1MB, 1)) MB"
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $archive -Headers $apiHeaders -UseBasicParsing
    $actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne ([string]$entry.assetSha256).ToLowerInvariant()) {
        throw "SHA-256 mismatch: got $actual, manifest pins $($entry.assetSha256)"
    }
    Write-Step 'SHA-256 verified'

    $runtimeRoot = Expand-RuntimePack $archive
    Write-Step "pack root: $runtimeRoot"

    if ((Test-Path -LiteralPath $Destination) -and $Force) {
        Remove-Item -LiteralPath $Destination -Recurse -Force
    }
    if (Test-Path -LiteralPath $Destination) {
        throw "$Destination already exists; pass -Force to replace it"
    }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Destination) | Out-Null
    Move-Item -LiteralPath $runtimeRoot -Destination $Destination
    Write-Step "installed to $Destination"

    Write-Host ''
    Write-Host 'Next: restart the application, then call mcp__ig5__ig5_doctor from a red-team session.'
    Write-Host 'It reports readiness=ready-to-start once the pack is found; the data lanes work either way.'
} finally {
    if (Test-Path -LiteralPath $scratch) { Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue }
}
