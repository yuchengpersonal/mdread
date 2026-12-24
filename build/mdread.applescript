-- mdread 启动器（Finder 中双击 / 把文件或文件夹拖到图标上）
--
-- 使用 app 包内部的运行时（Contents/Resources/mdread-root/），
-- mdread.app 可以单独拷到「应用程序」或桌面使用。

on runLauncher(argList)
	set embedded to "Contents/Resources/mdread-root/bin/mdread-open.sh"
	-- app 包内的运行时
	set appPath to POSIX path of (path to me)          -- 形如 /Applications/mdread.app/
	set scriptPath to appPath & embedded

	-- 这里不加 "&" 后台化：启动器自己已经用 nohup 把服务放进后台，
	-- 前台执行才能把非零退出码传回来，出错时 on error 才有机会弹窗。
	try
		do shell script quoted form of scriptPath & argList
	on error errMsg number errNum
		if errNum is not -128 then          -- -128 = 用户取消
			try
				tell application "System Events" to display alert "mdread 启动失败" message errMsg as critical
			end try
		end if
	end try
end runLauncher

on run
	runLauncher("")
end run

on open theFiles
	set argList to ""
	repeat with f in theFiles
		try
			set argList to argList & " " & quoted form of (POSIX path of f)
		end try
	end repeat
	runLauncher(argList)
end open
