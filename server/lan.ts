import type { NetworkInterfaceInfo } from 'node:os';

/*
 * Which IPv4 addresses to show friends as "Same Wi-Fi". Computers often have several adapters (Wi-Fi, Ethernet, a VPN,
 * VirtualBox/VMware/Docker/WSL bridges), so the list is filtered to real private-network addresses and sorted with the
 * most likely first: 192.168.x.x, then 10.x.x.x, then 172.16-31.x.x. The first one is what invite links use.
 */

/** Adapter names that are virtual or tunnels: macOS utun/bridge/awdl/llw/anpi, Linux docker/br-/veth/virbr/tun/tap/wg/tailscale, Windows vEthernet/VirtualBox/VMware/Hyper-V/WSL/Loopback/Tailscale/ZeroTier/OpenVPN. */
const VIRTUAL = /^(utun|bridge|awdl|llw|anpi|docker|br-|veth|virbr|vmnet|vboxnet|tun|tap|wg|tailscale|zt|lo\b)|vethernet|virtualbox|vmware|hyper-v|wsl|loopback|tailscale|zerotier|openvpn|wireguard|vpn|pseudo/i;

function rank(ip: string): number {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return 2;
  return 3;
}

export function pickLanAddresses(interfaces: Record<string, NetworkInterfaceInfo[] | undefined>): string[] {
  const found: { ip: string; rank: number; order: number }[] = [];
  let order = 0;
  for (const [name, list] of Object.entries(interfaces)) {
    if (VIRTUAL.test(name)) continue;
    for (const a of list ?? []) {
      // Node 18.0-18.3 reported family as a number; newer versions use 'IPv4'.
      const v4 = a.family === 'IPv4' || (a.family as unknown) === 4;
      if (!v4 || a.internal || a.address.startsWith('169.254.')) continue;
      found.push({ ip: a.address, rank: rank(a.address), order: order++ });
    }
  }
  // Public or unusual ranges (a VPN's, or a machine with a public address) come last; shared networks never have them as the LAN.
  return found.sort((x, y) => x.rank - y.rank || x.order - y.order).map((f) => f.ip);
}
