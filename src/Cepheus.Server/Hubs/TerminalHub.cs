using Cepheus.Core.Models;
using Microsoft.AspNetCore.SignalR;

namespace Cepheus.Server.Hubs;

public sealed class TerminalHub : Hub
{
    public async Task DispatchCommand(TerminalCommand command)
    {
        await Clients.All.SendAsync("TerminalCommand", command);
    }
}
