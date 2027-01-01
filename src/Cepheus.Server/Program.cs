using Cepheus.Server;

var host = await TerminalServerHost.StartAsync();
Console.WriteLine($"C.E.P.H.E.U.S. Cartography Server running at {host.BaseUrl} (by 404NyanFound)");
Console.WriteLine("Press Ctrl+C to shut down.");

var tcs = new TaskCompletionSource();
Console.CancelKeyPress += (_, e) =>
{
    e.Cancel = true;
    tcs.TrySetResult();
};

await tcs.Task;
await host.DisposeAsync();
