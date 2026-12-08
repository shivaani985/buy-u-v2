Option Explicit

If WScript.Arguments.Count <> 2 Then WScript.Quit 2

Dim command
command = Chr(34) & WScript.Arguments(0) & Chr(34) & " " & Chr(34) & WScript.Arguments(1) & Chr(34)
WScript.Quit CreateObject("WScript.Shell").Run(command, 0, True)
