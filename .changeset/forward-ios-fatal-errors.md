---
"@hot-updater/react-native": patch
---

iOS release builds terminate again on a fatal JavaScript error when no other fatal handler was installed. React Native's default handler is `nil`, so forwarding to the previous handler did nothing and the error was swallowed, which also kept it out of crash reporting.
