# Rechnet die Referenzwerte nach reference/out/.
# Python, Cache und Umgebung bleiben in diesem Ordner.
$ErrorActionPreference = 'Stop'
$env:UV_CACHE_DIR = Join-Path $PSScriptRoot '.uv\cache'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $PSScriptRoot '.uv\python'
$env:UV_PYTHON_PREFERENCE = 'only-managed'

uv run --project $PSScriptRoot python (Join-Path $PSScriptRoot 'make_reference.py')
exit $LASTEXITCODE
