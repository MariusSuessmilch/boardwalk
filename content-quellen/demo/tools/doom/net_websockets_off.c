//
// Replacement for src/net_websockets.c of cloudflare/doom-wasm (GPL-2 or later, like the original).
//
// The demo slide "Does it run Doom?" plays only alone and without network. This module has the same interface as the
// WebSocket module but opens no connection: every call fails. The rest of the engine stays unchanged, and the
// WebAssembly contains no WebSocket code (no -lwebsocket.js when linking).
//

#include <stddef.h>

#include "doomtype.h"
#include "net_defs.h"
#include "net_websockets.h"

static boolean Off_Init(void) { return false; }

static void Off_SendPacket(net_addr_t *addr, net_packet_t *packet) { (void)addr; (void)packet; }

static boolean Off_RecvPacket(net_addr_t **addr, net_packet_t **packet)
{
    (void)addr;
    (void)packet;
    return false;
}

static void Off_AddrToString(net_addr_t *addr, char *buffer, int buffer_len)
{
    (void)addr;
    if (buffer_len > 0) buffer[0] = '\0';
}

static void Off_FreeAddress(net_addr_t *addr) { (void)addr; }

static net_addr_t *Off_ResolveAddress(const char *address)
{
    (void)address;
    return NULL;
}

net_module_t net_websockets_module = {
    Off_Init, Off_Init, Off_SendPacket, Off_RecvPacket, Off_AddrToString, Off_FreeAddress, Off_ResolveAddress,
};
