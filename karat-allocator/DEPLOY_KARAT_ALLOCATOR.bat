@echo off
rem Deploys this folder to the Cloud Run service lucira-karat-allocator (same service, same URL, same sign-in settings).
rem To go back: Cloud Run console > lucira-karat-allocator > Revisions > send 100% traffic to lucira-karat-allocator-00188-6cn.
set "PATH=%LOCALAPPDATA%\Google\Cloud SDK\google-cloud-sdk\bin;%PATH%"
cd /d "%~dp0"
call gcloud run deploy lucira-karat-allocator --source . --region asia-south1 --project lucirajewelry-prod --quiet
echo.
echo Done. Open https://lucira-karat-allocator-385594025448.asia-south1.run.app/ and press Ctrl+F5.
pause
