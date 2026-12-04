# Push the Cuebind source to GitHub.
# Run from the repo folder:
#   .\push-to-github.ps1
# Create the empty repo on GitHub first (no README, no .gitignore, no licence).

param(
  [string]$RepoUrl = "https://github.com/cuebind/cuebind.git",
  [string]$Message = "Cuebind 0.5.0",
  [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw "Git is not installed. Get it from https://git-scm.com/download/win and try again."
}
if (-not (Test-Path ".\package.json") -or -not (Test-Path ".\electron-builder.yml")) {
  throw "Run this from the Cuebind repo folder (the one with package.json)."
}

# 1. Make sure build output and big binaries are ignored
$mustIgnore = @(
  "node_modules/", "out/", "dist/", "release/",
  "resources/bin/*", "!resources/bin/.gitkeep",
  "*.exe", "*.log", ".env"
)
$ignoreFile = ".\.gitignore"
if (-not (Test-Path $ignoreFile)) { New-Item $ignoreFile -ItemType File | Out-Null }
$existing = Get-Content $ignoreFile -ErrorAction SilentlyContinue
$missing = $mustIgnore | Where-Object { $existing -notcontains $_ }
if ($missing) {
  Add-Content $ignoreFile ("`n# added by push-to-github.ps1`n" + ($missing -join "`n"))
  Write-Host "Added to .gitignore: $($missing -join ', ')"
}

# 2. Start a repo if there isn't one
if (-not (Test-Path ".\.git")) { git init | Out-Null }
git branch -M $Branch

# 3. Point at GitHub
$remotes = git remote
if ($remotes -contains "origin") { git remote set-url origin $RepoUrl }
else { git remote add origin $RepoUrl }

# 4. Stage and review
git add -A
$files = git diff --cached --name-only
if (-not $files) { Write-Host "Nothing new to commit."; exit 0 }

$big = $files | Where-Object { (Test-Path $_) -and ((Get-Item $_).Length -gt 20MB) }
if ($big) {
  git reset | Out-Null
  throw "These files are over 20 MB and should not go in git:`n$($big -join "`n")`nAdd them to .gitignore and run again."
}

Write-Host "`nFiles to be pushed: $(@($files).Count)"
git status --short
$answer = Read-Host "`nPush these to $RepoUrl ? (y/n)"
if ($answer -ne "y") { git reset | Out-Null; Write-Host "Cancelled. Nothing was pushed."; exit 0 }

# 5. Commit and push
git commit -m $Message
git push -u origin $Branch
Write-Host "`nDone. Next: create a release and upload release\Cuebind-Setup-0.5.0.exe"
