// Livery Legend for Windows: one .exe that carries the web app inside it, serves it on this computer only,
// and opens it in its own Edge (or Chrome) window. Closing that window quits. Nothing is installed and
// nothing leaves the computer: every livery is converted inside the window.
//
// Built by tools/build-exe.mjs with the C# compiler that ships with Windows (.NET Framework 4).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Livery Legend")]
[assembly: AssemblyProduct("Livery Legend")]
[assembly: AssemblyDescription("Turns liveries into files for the NVAN A320 Professional")]
[assembly: AssemblyVersion("1.1.0.0")]

static class LiveryLegend
{
    static readonly Dictionary<string, byte[]> Files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);

    static readonly Dictionary<string, string> Types = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" }, { ".mjs", "text/javascript; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" }, { ".json", "application/json" }, { ".png", "image/png" }, { ".svg", "image/svg+xml" },
        { ".ico", "image/x-icon" }, { ".webp", "image/webp" }, { ".jpg", "image/jpeg" }, { ".txt", "text/plain; charset=utf-8" },
    };

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            LoadApp();
            int port = FreePort();
            string root = "http://localhost:" + port + "/";
            var listener = new HttpListener();
            listener.Prefixes.Add(root);
            listener.Start();
            var server = new Thread(() => Serve(listener)) { IsBackground = true };
            server.Start();

            Process window = OpenWindow(root);
            if (window != null)
            {
                window.WaitForExit();
            }
            else
            {
                Process.Start(root);
                MessageBox.Show("Livery Legend is open in your browser at\n" + root + "\n\nKeep this message open while you use it; press OK to quit.",
                    "Livery Legend", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            listener.Stop();
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show("Livery Legend could not start:\n\n" + e.Message, "Livery Legend", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static void LoadApp()
    {
        var asm = Assembly.GetExecutingAssembly();
        using (var s = asm.GetManifestResourceStream("app.zip"))
        {
            if (s == null) throw new Exception("The app is missing from this .exe; build it again.");
            using (var zip = new ZipArchive(s, ZipArchiveMode.Read))
            {
                foreach (var e in zip.Entries)
                {
                    if (e.FullName.EndsWith("/")) continue;
                    using (var es = e.Open())
                    using (var ms = new MemoryStream())
                    {
                        es.CopyTo(ms);
                        Files["/" + e.FullName.Replace('\\', '/')] = ms.ToArray();
                    }
                }
            }
        }
    }

    static int FreePort()
    {
        var l = new TcpListener(IPAddress.Loopback, 0);
        l.Start();
        int port = ((IPEndPoint)l.LocalEndpoint).Port;
        l.Stop();
        return port;
    }

    static void Serve(HttpListener listener)
    {
        while (listener.IsListening)
        {
            HttpListenerContext ctx;
            try { ctx = listener.GetContext(); }
            catch { return; }
            ThreadPool.QueueUserWorkItem(_ => Answer(ctx));
        }
    }

    static void Answer(HttpListenerContext ctx)
    {
        var res = ctx.Response;
        try
        {
            string path = Uri.UnescapeDataString(ctx.Request.Url.AbsolutePath);
            if (path.EndsWith("/")) path += "index.html";
            byte[] body;
            if (ctx.Request.HttpMethod != "GET" && ctx.Request.HttpMethod != "HEAD") { res.StatusCode = 405; res.Close(); return; }
            if (!Files.TryGetValue(path, out body)) { res.StatusCode = 404; res.Close(); return; }
            string type;
            res.ContentType = Types.TryGetValue(Path.GetExtension(path), out type) ? type : "application/octet-stream";
            res.AddHeader("Cache-Control", "no-cache");
            res.AddHeader("X-Content-Type-Options", "nosniff");
            res.ContentLength64 = body.Length;
            if (ctx.Request.HttpMethod == "GET") res.OutputStream.Write(body, 0, body.Length);
            res.Close();
        }
        catch
        {
            try { res.Abort(); } catch { }
        }
    }

    /** Edge (on every Windows 10/11 PC) or Chrome in app mode, with its own profile so it is its own window. */
    static Process OpenWindow(string url)
    {
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string profile = Path.Combine(local, "LiveryLegend", "window");
        Directory.CreateDirectory(profile);
        var candidates = new List<string>();
        foreach (var pf in new[] { Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("ProgramFiles"), local })
        {
            if (string.IsNullOrEmpty(pf)) continue;
            candidates.Add(Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"));
            candidates.Add(Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"));
        }
        foreach (var exe in candidates)
        {
            if (!File.Exists(exe)) continue;
            var psi = new ProcessStartInfo(exe,
                "--app=" + url + " --user-data-dir=\"" + profile + "\" --no-first-run --no-default-browser-check --window-size=1400,900")
            { UseShellExecute = false };
            return Process.Start(psi);
        }
        return null;
    }
}
