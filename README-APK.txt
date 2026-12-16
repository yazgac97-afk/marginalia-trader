Marginalia - build the Android APK on your Windows PC
=====================================================

1. Extract this whole folder (e.g. to C:\MarginaliaAPK). Keep the folder structure.
2. Double-click BUILD-APK.bat.
3. Wait. The first run downloads, only if you don't already have them:
     - Java 21 (Eclipse Temurin, ~190 MB)
     - Android command-line tools (~156 MB, checksum-verified) + Android platform 36 / build tools
     - Gradle and the app's libraries
   Everything goes into %LOCALAPPDATA%\MarginaliaBuild - nothing is installed system-wide.
   If the internet drops, just run BUILD-APK.bat again: it resumes.
4. When it says "Done!", Marginalia.apk is on your Desktop (Explorer opens on it).
5. Send the APK to your phone (USB cable, Google Drive, Telegram/WhatsApp to yourself),
   tap it, and allow "Install unknown apps" when Android asks.

Later builds take about a minute (nothing is downloaded again).
