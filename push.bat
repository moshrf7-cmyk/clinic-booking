@echo off
cd /d "%USERPROFILE%\Desktop\clinic-booking"
echo === Updating GitHub with the new static site ===
del /q server.js package.json package-lock.json render.yaml .env.example 2>nul
rmdir /s /q src 2>nul
rmdir /s /q public 2>nul
rmdir /s /q data 2>nul
rmdir /s /q scripts 2>nul
rmdir /s /q tests 2>nul
git add -A
git commit -m "Convert clinic booking to a static site backed by Firestore"
git branch -M main
git remote set-url origin https://github.com/moshrf7-cmyk/clinic-booking.git
git push -u origin main
echo.
echo === DONE - you can close this window ===
pause
