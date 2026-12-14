/* =========================================================================
   WindowEmbedder - makes the Ikemen GO window cover the RPG Maker MZ window.

   Both programs are separate native windows. Reparenting an SDL/OpenGL window
   as a child (SetParent + WS_CHILD) can lose its rendering surface, so this
   helper instead turns the Ikemen window into a frameless overlay: it strips
   the frame, hides it from the taskbar, and keeps it exactly over the MZ
   window's client area. The player sees one window; when Ikemen exits, the
   overlay disappears and MZ is revealed.

   Usage:
     WindowEmbedder.exe <parent pid|0> <child pid> <parent title|-> [logfile]

   Built with the .NET Framework compiler:
     csc.exe /target:exe /out:WindowEmbedder.exe WindowEmbedder.cs
   ========================================================================= */

using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class WindowEmbedder
{
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    private static extern IntPtr GetWindow(IntPtr hWnd, uint command);
    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr hWnd, int index);
    [DllImport("user32.dll")]
    private static extern int SetWindowLong(IntPtr hWnd, int index, int value);
    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")]
    private static extern bool GetClientRect(IntPtr hWnd, out Rect rect);
    [DllImport("user32.dll")]
    private static extern bool ClientToScreen(IntPtr hWnd, ref Point point);
    [DllImport("user32.dll")]
    private static extern IntPtr SetFocus(IntPtr hWnd);
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);

    private struct Rect { public int Left, Top, Right, Bottom; }
    private struct Point { public int X, Y; }

    private const int GWL_STYLE = -16;
    private const int GWL_EXSTYLE = -20;
    private const int WS_POPUP = unchecked((int)0x80000000);
    private const int WS_CAPTION = 0x00C00000;
    private const int WS_THICKFRAME = 0x00040000;
    private const int WS_MINIMIZEBOX = 0x00020000;
    private const int WS_MAXIMIZEBOX = 0x00010000;
    private const int WS_SYSMENU = 0x00080000;
    private const int WS_VISIBLE = 0x10000000;
    private const int WS_EX_TOOLWINDOW = 0x00000080;
    private const int WS_EX_TOPMOST = 0x00000008;
    private const uint SWP_FRAMECHANGED = 0x0020;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private const uint GW_OWNER = 4;

    private static string logPath = null;

    private static void Log(string message)
    {
        if (string.IsNullOrEmpty(logPath)) return;
        try
        {
            File.AppendAllText(logPath, DateTime.Now.ToString("HH:mm:ss.fff") + " " + message + Environment.NewLine);
        }
        catch
        {
            /* logging must never break the embedder */
        }
    }

    private static string Hex(IntPtr value) { return value.ToInt64().ToString("X"); }

    private static int Main(string[] args)
    {
        if (args.Length < 2)
        {
            Console.Error.WriteLine("usage: WindowEmbedder.exe <parent pid|0> <child pid> <parent title|-> [logfile]");
            return 2;
        }
        uint parentPid = uint.Parse(args[0]);
        uint childPid = uint.Parse(args[1]);
        string parentTitle = args.Length > 2 && args[2] != "-" ? args[2] : null;
        if (args.Length > 3) logPath = args[3];
        Log("start parentPid=" + parentPid + " parentTitle=\"" + parentTitle + "\" childPid=" + childPid);

        IntPtr parent = IntPtr.Zero;
        if (parentPid != 0) parent = FindTopLevelWindow(parentPid, null, 15000);
        if (parent == IntPtr.Zero && parentTitle != null) parent = FindTopLevelWindow(0, parentTitle, 15000);
        if (parent == IntPtr.Zero)
        {
            Log("parent window not found");
            return 3;
        }
        IntPtr child = FindTopLevelWindow(childPid, null, 30000);
        if (child == IntPtr.Zero)
        {
            Log("child window not found");
            return 4;
        }
        Log("parent hwnd=0x" + Hex(parent) + " child hwnd=0x" + Hex(child));

        // Frameless, taskbar-less overlay.
        int style = GetWindowLong(child, GWL_STYLE);
        SetWindowLong(child, GWL_STYLE, (style & ~(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU)) | WS_POPUP | WS_VISIBLE);
        int exStyle = GetWindowLong(child, GWL_EXSTYLE);
        SetWindowLong(child, GWL_EXSTYLE, exStyle | WS_EX_TOOLWINDOW);

        Cover(child, parent);
        SetForegroundWindow(child);
        SetFocus(child);

        int ticks = 0;
        while (IsWindow(parent) && IsWindow(child))
        {
            Thread.Sleep(100);
            if (++ticks % 5 == 0) Cover(child, parent);
        }
        Log("window closed; exiting");
        return 0;
    }

    /** Place the overlay exactly over the parent's client area. */
    private static void Cover(IntPtr child, IntPtr parent)
    {
        Rect rect;
        if (!GetClientRect(parent, out rect)) return;
        Point origin = new Point();
        origin.X = rect.Left;
        origin.Y = rect.Top;
        ClientToScreen(parent, ref origin);
        int width = rect.Right - rect.Left;
        int height = rect.Bottom - rect.Top;
        if (width <= 0 || height <= 0) return;
        bool ok = SetWindowPos(child, IntPtr.Zero, origin.X, origin.Y, width, height, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        if (coverLogs++ < 3) Log("cover " + origin.X + "," + origin.Y + " " + width + "x" + height + " -> " + ok);
    }

    private static int coverLogs = 0;

    /// <summary>First visible top-level window of a process, or with a title.</summary>
    private static IntPtr FindTopLevelWindow(uint pid, string titleContains, int timeoutMs)
    {
        Stopwatch clock = Stopwatch.StartNew();
        while (clock.ElapsedMilliseconds < timeoutMs)
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                if (GetWindow(hWnd, GW_OWNER) != IntPtr.Zero) return true;
                if (pid != 0)
                {
                    uint windowPid;
                    GetWindowThreadProcessId(hWnd, out windowPid);
                    if (windowPid != pid) return true;
                }
                if (titleContains != null)
                {
                    StringBuilder text = new StringBuilder(512);
                    GetWindowText(hWnd, text, text.Capacity);
                    if (text.ToString().IndexOf(titleContains, StringComparison.OrdinalIgnoreCase) < 0) return true;
                }
                found = hWnd;
                return false;
            }, IntPtr.Zero);
            if (found != IntPtr.Zero) return found;
            Thread.Sleep(250);
        }
        return IntPtr.Zero;
    }
}
