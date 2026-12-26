// Shared-server diagnostics belong to the Windows user, outside the verified helper directory.
using System.Runtime.ExceptionServices;
using System.Text;

namespace DeepSeek.Cua.Windows;

internal sealed class NativeExceptionLog : IDisposable
{
    private readonly string runtime;
    private readonly object gate = new();
    private bool writing;
    private bool disposed;

    internal NativeExceptionLog(string runtime)
    {
        this.runtime = runtime;
        AppDomain.CurrentDomain.FirstChanceException += FirstChance;
        AppDomain.CurrentDomain.UnhandledException += Unhandled;
        Write("Startup", $"Shared server PID {Environment.ProcessId}");
    }

    private void FirstChance(object? sender, FirstChanceExceptionEventArgs args)
        => Write("FirstChanceException", args.Exception);

    private void Unhandled(object? sender, UnhandledExceptionEventArgs args)
        => Write($"UnhandledException (terminating={args.IsTerminating})", args.ExceptionObject);

    private void Write(string kind, object value)
    {
        lock (gate)
        {
            // First-chance notifications also fire for failures while formatting or writing this log.
            if (disposed || writing) return;
            writing = true;
            try
            {
                var entry = $"[{DateTimeOffset.UtcNow:O}] {kind} PID={Environment.ProcessId} Thread={Environment.CurrentManagedThreadId}{Environment.NewLine}{value.ToString()}{Environment.NewLine}";
                var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (local.Length == 0) throw new IOException("Local application data directory is unavailable");
                var directory = Directory.CreateDirectory(Path.Combine(local, "DeepSeekHarness", "cua", "logs"));
                File.AppendAllText(Path.Combine(directory.FullName, $"{runtime}.log"), entry, Encoding.UTF8);
            }
            catch (Exception error)
            {
                try { Console.Error.WriteLine($"NATIVE_LOG: Could not append to the Windows CUA log: {error}"); }
                catch (Exception diagnosticError) { _ = diagnosticError; /* Diagnostic failures must not escape an exception event handler. */ }
            }
            finally { writing = false; }
        }
    }

    public void Dispose()
    {
        lock (gate)
        {
            if (disposed) return;
            disposed = true;
            AppDomain.CurrentDomain.FirstChanceException -= FirstChance;
            AppDomain.CurrentDomain.UnhandledException -= Unhandled;
        }
    }
}
