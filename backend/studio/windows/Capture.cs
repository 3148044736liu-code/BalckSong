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

[assembly:AssemblyTitle("聊一寮Agent助手")]
[assembly:AssemblyProduct("聊一寮Agent助手")]
[assembly:AssemblyVersion("1.4.3.0")]

class Capture : Form {
    readonly Color sea = Color.FromArgb(47,96,141);
    readonly Color ink = Color.FromArgb(32,48,57);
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
    readonly Color green = Color.FromArgb(29,132,91);
    readonly Color amber = Color.FromArgb(185,103,21);
    Label connectionLabel;
    Panel body;
    Panel pairRow;
    PictureBox light;
    Button login, copy;
    readonly ToolTip tips = new ToolTip();
    bool online, needsCode, remembered;
    Color lightColor;
    void Connection(bool ok,string label,string explanation){
        online=ok;
        lightColor=ok?green:amber;
        light.Invalidate();
        connectionLabel.Text=label;
        connectionLabel.ForeColor=lightColor;
        tips.SetToolTip(connectionLabel,explanation);
        tips.SetToolTip(light,explanation);
        copy.Enabled=ok;
        if(!ok){retry.Enabled=false;login.Enabled=false;}
    }
    void LayoutPair(){
        bool show=needsCode || !remembered;
        pairRow.Visible=show;
        int margin=Math.Max(1,body.Width*8/524);
        body.Top=show?pairRow.Bottom+margin:pairRow.Top+margin/2;
        ClientSize=new Size(ClientSize.Width,body.Bottom+margin*2);
        connect.Text=worker!=null?"断开连接":show?"连接工作台":"重新连接";
        AcceptButton=show && worker==null?connect:null;
    }
    Capture(){
        Text="聊一寮Agent助手";
        AutoScaleMode=AutoScaleMode.Dpi;
        AutoScaleDimensions=new SizeF(96,96);
        ClientSize=new Size(524,460);
        Font=new Font("Microsoft YaHei UI",10);
        StartPosition=FormStartPosition.CenterScreen;
        BackColor=Color.White;
        FormBorderStyle=FormBorderStyle.FixedSingle;
        MaximizeBox=false;
        using(var resource=Assembly.GetExecutingAssembly().GetManifestResourceStream("liao-symbol.ico")){
            using(var mark=new Icon(resource,new Size(64,64))){
                Icon=(Icon)mark.Clone();
                Controls.Add(new PictureBox {Image=mark.ToBitmap(),SizeMode=PictureBoxSizeMode.Zoom,Bounds=new Rectangle(22,18,50,50)});
            }
        }
        Caption("聊一寮Agent助手",80,18,270,49,20,ink,true);
        ActionButton("打开工作台  ↗",360,23,136,true,delegate {
            if(online){WriteLine("access open");return;}
            try{Process.Start("https://himice.net/tide-copilot/");}catch{hint.Text="请在浏览器打开 himice.net/tide-copilot/";}
        });
        light=new PictureBox {Bounds=new Rectangle(29,92,14,14),AccessibleName="工作台服务连接指示灯"};
        light.Paint+=(s,e)=>{e.Graphics.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using(var brush=new SolidBrush(lightColor))e.Graphics.FillEllipse(brush,2,2,10,10);};
        Controls.Add(light);
        connectionLabel=Caption("",50,82,294,33,11,gray,true);
        connect=ActionButton("",360,79,136,false,Toggle);
        pairRow=new Panel {Bounds=new Rectangle(28,130,468,56)};
        Controls.Add(pairRow);
        var pairTitle=Caption("首次配对码",0,2,98,31,10,gray);
        pairRow.Controls.Add(pairTitle);
        code=new TextBox {AccessibleName="工作台首次配对码",Font=new Font("Consolas",13),Bounds=new Rectangle(106,4,350,29),MaxLength=24};
        pairRow.Controls.Add(code);
        tips.SetToolTip(code,"在工作台的采集设备设置中获取 24 位配对码。");
        body=new Panel {Left=0,Width=524,Height=282};
        Controls.Add(body);
        var border=new Panel{BackColor=Color.FromArgb(225,232,236),Bounds=new Rectangle(28,0,468,1)};body.Controls.Add(border);
        state=Caption("等待连接",28,12,468,32,14,ink,true);
        body.Controls.Add(state);
        body.Controls.Add(Caption("直播间号",28,55,215,22,9,gray));
        body.Controls.Add(Caption("本场采集弹幕",270,55,226,22,9,gray));
        room=Caption("—",28,77,224,30,14,ink,true);body.Controls.Add(room);
        count=Caption("—",270,77,226,30,14,ink,true);body.Controls.Add(count);
        hint=Caption("",28,110,468,50,10,gray);body.Controls.Add(hint);
        retry=ActionButton("打开采集窗口",28,175,228,false,delegate {WriteLine("retry");});
        body.Controls.Add(retry);
        login=ActionButton("登录副播账号",268,175,228,false,delegate {WriteLine("sender");});
        body.Controls.Add(login);
        var recording=ActionButton("录音与复盘  ↗",28,228,228,false,delegate {
            try{Process.Start("https://himice.net/tide-copilot/#postlive");}catch{hint.Text="请在工作台打开录音与复盘。";}
        });body.Controls.Add(recording);
        copy=ActionButton("复制工作台登录链接",268,228,228,false,delegate {WriteLine("access copy");});body.Controls.Add(copy);
        remembered=Stored().Length>0;
        Connection(false,remembered?"工作台服务 · 待连接":"工作台服务 · 待配对","收到商家工作台的同步确认后亮绿灯。");
        hint.Text=remembered?"将使用本机保存的配对信息连接工作台。":"在工作台获取配对码，首次连接这台电脑时填写一次。";
        LayoutPair();
        Shown+=(s,e)=>{if(remembered)Toggle(this,EventArgs.Empty);};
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
        if(key.Length==0 && !needsCode)key=Stored();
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
                LayoutPair();
                Connection(false,needsCode?"工作台服务 · 待配对":"工作台服务 · 未连接","当前未连接商家后台。");
                if(!finished){state.Text="采集程序意外退出";hint.Text="请完整解压安装包，再点击连接工作台。";}
            }));
        });
        try{
            worker=current;
            current.Start();
            current.BeginOutputReadLine();
            current.BeginErrorReadLine();
            finished=false;
            code.Enabled=false;
            LayoutPair();
            Connection(false,"工作台服务 · 连接中","正在等待商家工作台确认。");
            room.Text=count.Text="—";
            state.Text="正在连接工作台…";
            WriteLine(key);
            code.Clear();
        } catch {
            current.Dispose();worker=null; LayoutPair(); code.Enabled=true;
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
        if(line=="workbench-online"){
            Connection(true,"工作台服务 · 已连接","采集电脑已与商家后台同步。");
            return;
        }
        if(line=="access-offline"){hint.Text="助手尚未连接商家后台，请等待重连。";return;}
        if(line=="waiting-room"){hint.Text="工作台开启本场后会打开直播间。";return;}
        if(Regex.IsMatch(line,@"^credential \d{1,24} [a-f0-9]{64}$")){
            try {SaveCredential("resume "+line.Substring(11));remembered=true;needsCode=false;LayoutPair();}catch{hint.Text="无法记住此设备，下次需要重新配对。";} return;
        }
        if(line=="sender-error"){hint.Text="副播账号窗口无法打开，请关闭旧窗口后再试。";return;}
        if(line.StartsWith("room ")){room.Text=line.Substring(5);return;}
        if(line.StartsWith("count ")){
            count.Text=line.Substring(6);
            if(count.Text!="0")state.Text="采集中 · 已收到弹幕";
            return;
        }
        retry.Enabled=online && (line=="error" || line=="closed" || line=="live" || line=="window-paused");
        login.Enabled=retry.Enabled;
        switch(line){
            case "ready":state.Text="等待开场";hint.Text="在工作台开始新场次后，采集电脑会打开一次直播间。";break;
            case "connecting":state.Text="正在打开直播间…";hint.Text="请保持采集窗口打开，系统将自动接收新评论。";break;
            case "live":state.Text=count.Text=="0"?"直播中 · 等待新弹幕":"采集中 · 已收到弹幕";hint.Text="保持 Chrome 窗口打开。在工作台开启全程录音；弹幕与口播按同一场次归档。";break;
            case "window-paused":state.Text="等待打开采集窗口";hint.Text="工作台已有场次。点击「打开采集窗口」继续采集。";break;
            case "closed":state.Text="暂未开播或采集窗口已关闭";hint.Text="开播后点击「打开采集窗口」。下播后可在工作台结束本场。";break;
            case "error":state.Text="暂时无法读取直播间";hint.Text="请检查网络和 Chrome 窗口后重试。";break;
            case "reconnecting":Connection(false,"工作台服务 · 重连中","正在恢复与商家后台的连接。");state.Text="等待工作台重新连接";hint.Text="断线期间可能遗漏弹幕，请保持网络连接。";break;
            default:
                finished=true;
                if(line=="denied"){needsCode=true;LayoutPair();}
                Connection(false,needsCode?"工作台服务 · 待配对":"工作台服务 · 未连接","当前未连接商家后台。");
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
            if(!unique){MessageBox.Show("请切换到已打开的聊一寮Agent助手。");return;}
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new Capture());
        }
    }
}
