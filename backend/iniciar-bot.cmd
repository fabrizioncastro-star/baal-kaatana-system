@echo off
rem Bot de WhatsApp: se reinicia solo si se cierra por un error.
title Bot de WhatsApp - Baal Kaatana
cd /d "%~dp0"
:inicio
node scripts\bot-whatsapp.js
timeout /t 15 /nobreak >nul
goto inicio
