using System;
using System.Drawing;
using System.Security.Cryptography;
using System.Text;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using System.Reflection;
using System.Threading;

[assembly:AssemblyTitle("潮汐采集助手")]
[assembly:AssemblyProduct("潮汐副播")]
[assembly:AssemblyVersion("1.4.2.0")]

class Capture : Form {
    readonly Color sea = Color.FromArgb(19,103,218);
    readonly Color ink = Color.FromArgb(19,46,79);
    readonly Color gray = Color.FromArgb(77,102,131);
    readonly string path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"runtime");
    TextBox code;
    Label state, room, count, hint;
    Button connect, retry;
    Process worker;
    bool closing;
    readonly string credential=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TideCopilot","device.bin");
    string Stored(){
        try {return Encoding.ASCII.GetString(ProtectedData.Unprotect(File.ReadAllBytes(credential),null,DataProtectionScope.CurrentUser));}
        catch {return "";}
    }
    void SaveCredential(string value){
        var bytes=ProtectedData.Protect(Encoding.ASCII.GetBytes(value),null,DataProtectionScope.CurrentUser);
        Directory.CreateDirectory(Path.GetDirectoryName(credential));
        File.WriteAllBytes(credential+".new",bytes);
        if(File.Exists(credential))File.Replace(credential+".new",credential,null);
        else File.Move(credential+".new",credential);
    }

    Label Caption(string text,int x,int y,int width,int height,float size,Color color,bool bold=false) {
        var label=new Label { Text=text, Bounds=new Rectangle(x,y,width,height), ForeColor=color,
            Font=new Font("Microsoft YaHei UI",size,bold?FontStyle.Bold:FontStyle.Regular),
            TextAlign=ContentAlignment.MiddleLeft, AutoEllipsis=true };
        Controls.Add(label);
        return label;
    }
    Button ActionButton(string name,int x,int y,int w,bool primary,EventHandler handler) {
        var button=new Button {Text=name, Bounds=new Rectangle(x,y,w,40), FlatStyle=FlatStyle.Flat,
            ForeColor=primary?Color.White:sea, BackColor=primary?sea:Color.White, Cursor=Cursors.Hand};
        button.FlatAppearance.BorderColor=primary?sea:Color.FromArgb(195,218,245);
        button.Click+=handler;
        Controls.Add(button);
        return button;
    }
    Capture(){
        Text="潮汐采集助手";
        AutoScaleMode=AutoScaleMode.Dpi;
        AutoScaleDimensions=new SizeF(96,96);
        ClientSize=new Size(520,492);
        Font=new Font("Microsoft YaHei UI",10);
        StartPosition=FormStartPosition.CenterScreen;
        BackColor=Color.White;
        FormBorderStyle=FormBorderStyle.FixedSingle;
        MaximizeBox=false;
        ShowIcon=false;
        Caption("潮汐副播",28,16,210,28,11,sea,true);
        Caption("直播采集助手",26,45,265,42,20,ink,true);
        ActionButton("打开工作台  ↗",356,34,136,false,delegate {
            if(worker!=null){WriteLine("access open");return;}
            try{Process.Start("https://himice.net/tide-copilot/");}catch{hint.Text="请在浏览器打开 himice.net/tide-copilot/";}
        });
        Caption("工作台配对码",28,106,400,26,10,gray);
        code=new TextBox {Font=new Font("Consolas",14),Bounds=new Rectangle(30,143,312,35), MaxLength=64};
        Controls.Add(code);
        connect=ActionButton("配对连接",356,137,136,true,Toggle);
        AcceptButton=connect;
        state=Caption("等待配对",28,197,460,34,13,sea,true);
        Caption("直播间号",28,246,200,22,10,gray);
        Caption("本场采集弹幕",286,246,195,22,10,gray);
        room=Caption("—",28,268,255,38,14,ink,true);
        count=Caption("—",286,268,200,38,14,ink,true);
        hint=Caption("在工作台「直播间管理」获取配对码，粘贴到上方。配对后按工作台指令打开独立 Chrome 窗口。",28,310,464,60,10,gray);
        retry=ActionButton("重新打开采集窗口",28,376,182,false,delegate { WriteLine("retry"); });
        retry.Enabled=false;
        ActionButton("主播录音与播后复盘  ↗",28,432,260,false,delegate {
            try{Process.Start("https://himice.net/tide-copilot/#postlive");}catch{hint.Text="请打开工作台，点击全程录音；结束本场后查看复盘。";}
        });
        ActionButton("复制工作台登录链接",294,432,198,false,delegate {if(worker!=null)WriteLine("access copy");else hint.Text="请先连接采集助手。";});
        ActionButton("登录副播账号",278,376,214,false,delegate { if(worker==null){state.Text="请先连接工作台";return;} WriteLine("sender");hint.Text="在采集直播间的 Chrome 窗口登录非开播账号，收弹幕和回复都使用此窗口。"; });
        Shown+=(s,e)=>{if(Stored().Length>0)Toggle(this,EventArgs.Empty);};
    }
    string FindChrome(){
        foreach(var root in new[]{ "ProgramW6432","ProgramFiles","ProgramFiles(x86)","LOCALAPPDATA" }){
            var folder=Environment.GetEnvironmentVariable(root);
            if(String.IsNullOrEmpty(folder))continue;
            var chrome=Path.Combine(folder,@"Google\Chrome\Application\chrome.exe");
            if(File.Exists(chrome))return chrome;
        }
        return null;
    }
    void WriteLine(string line){
        try {if(worker!=null) worker.StandardInput.WriteLine(line);}
        catch(IOException){state.Text="连接已关闭";}
        catch(InvalidOperationException){state.Text="请重新配对";}
    }
    void Toggle(object sender,EventArgs e){
        if(worker!=null){
            connect.Enabled=false;
            WriteLine("stop");
            return;
        }
        var key=code.Text.Trim().ToLowerInvariant();
        if(key.Length==0)key=Stored();
        if(!Regex.IsMatch(key,@"^(?:[0-9a-f]{24}|resume \d{1,24} [a-f0-9]{64})$")){
            state.Text="请输入完整的 24 位配对码";
            return;
        }
        var chrome=FindChrome();
        if(chrome==null){state.Text="请先安装 Google Chrome";return;}
        var start=new ProcessStartInfo(Path.Combine(path,"node.exe"),"capture.mjs"){
            UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=path,
            RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
        };
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        start.EnvironmentVariables.Remove("NODE_PATH");
        start.EnvironmentVariables["TIDE_BROWSER"]=chrome;
        var current=new Process {StartInfo=start,EnableRaisingEvents=true};
        current.OutputDataReceived+=(s,args)=>{if(args.Data!=null) Dispatch(current,()=>UpdateState(args.Data));};
        current.ErrorDataReceived+=(s,args)=>{};
        current.Exited+=(s,args)=>Dispatch(current,()=>{
            current.WaitForExit();
            BeginInvoke((Action)(()=>{
                if(worker!=current)return;
                worker=null;
                current.Dispose();
                connect.Enabled=true;
                code.Enabled=true;
                retry.Enabled=false;
                connect.Text="配对连接";
                if(!finished){state.Text="采集程序意外退出";hint.Text="请完整解压压缩包并重新获取配对码。";}
            }));
        });
        try{
            worker=current;
            current.Start();
            current.BeginOutputReadLine();
            current.BeginErrorReadLine();
            finished=false;
            code.Enabled=false;
            connect.Text="断开连接";
            room.Text=count.Text="—";
            state.Text="正在连接工作台…";
            WriteLine(key);
            code.Clear();
        } catch {
            current.Dispose();worker=null;
            state.Text="启动失败，请完整解压压缩包";
        }
    }
    bool finished;
    void Dispatch(Process source,Action action){
        if(closing || !IsHandleCreated)return;
        try {BeginInvoke((Action)(()=>{if(!closing && source==worker)action();}));}
        catch(InvalidOperationException){}
    }
    void UpdateState(string line){
        if(Regex.IsMatch(line,@"^access (?:open|copy) [a-f0-9]{48}$")){
            var fields=line.Split(' ');
            var url="https://himice.net/tide-copilot/#device="+fields[2];
            try {
                if(fields[1]=="open")Process.Start(url);
                else {Clipboard.SetText(url);hint.Text="登录链接已复制。在商家的另一台电脑打开，5 分钟内有效，限用一次。";}
            } catch {hint.Text="无法打开或复制登录链接，请重试。";} return;
        }
        if(line=="access-offline"){hint.Text="助手尚未连接商家后台，请等待重连。";return;}
        if(line=="waiting-room"){hint.Text="工作台开启本场后会打开直播间。";return;}
        if(Regex.IsMatch(line,@"^credential \d{1,24} [a-f0-9]{64}$")){
            try {SaveCredential("resume "+line.Substring(11));}catch{hint.Text="无法记住此设备，下次需要重新配对。";} return;
        }
        if(line=="sender-error"){hint.Text="副播账号窗口无法打开，请关闭旧窗口后再试。";return;}
        if(line.StartsWith("room ")){room.Text=line.Substring(5);return;}
        if(line.StartsWith("count ")){
            count.Text=line.Substring(6);
            if(count.Text!="0")state.Text="采集中 · 已收到弹幕";
            return;
        }
        retry.Enabled=line=="error" || line=="closed" || line=="live";
        switch(line){
            case "ready":state.Text="配对成功 · 等待工作台";hint.Text="保持助手运行，工作台将自动接入。";break;
            case "connecting":state.Text="正在打开直播间…";hint.Text="请保持采集窗口打开，系统将自动接收新评论。";break;
            case "live":state.Text=count.Text=="0"?"直播中 · 等待新弹幕":"采集中 · 已收到弹幕";hint.Text="保持 Chrome 窗口打开。在工作台开启全程录音；弹幕与口播按同一场次归档。";break;
            case "closed":state.Text="暂未开播或采集窗口已关闭";hint.Text="确认开播后可重新打开采集窗口。下播后请在工作台结束记录。";break;
            case "error":state.Text="暂时无法读取直播间";hint.Text="请检查网络和 Chrome 窗口后重试。";break;
            case "reconnecting":state.Text="连接中断 · 正在重连";hint.Text="断线期间可能遗漏弹幕，请保持网络连接。";break;
            default:
                finished=true;
                state.Text=line=="denied"?"配对码失效或已使用":line=="replaced"?"已切换至另一台设备":line=="offline"?"无法连接工作台":"已断开";
                hint.Text="已记住的设备可直接重连。若已更换设备，请重新配对。";
                break;
        }
    }
    protected override void OnFormClosing(FormClosingEventArgs e){
        closing=true;
        if(worker!=null){
            WriteLine("stop");
            if(!worker.WaitForExit(6500))worker.Kill();
            worker.Dispose();
        }
        base.OnFormClosing(e);
    }
    [STAThread] static void Main(){
        bool unique;
        using(var mutex=new Mutex(true,@"Local\TideCaptureDesktop",out unique)){
            if(!unique){MessageBox.Show("请切换到已打开的潮汐采集助手。");return;}
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new Capture());
        }
    }
}
