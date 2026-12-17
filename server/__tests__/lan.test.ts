import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { pickLanAddresses } from '../lan.ts';

const v4 = (address: string, internal = false): NetworkInterfaceInfo => ({ address, netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal, cidr: `${address}/24` });
const v6 = (address: string): NetworkInterfaceInfo => ({ address, netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '00:00:00:00:00:00', internal: false, cidr: `${address}/64`, scopeid: 0 });

describe('pickLanAddresses', () => {
  it('a plain Wi-Fi laptop: its one address', () => {
    expect(pickLanAddresses({ lo0: [v4('127.0.0.1', true)], en0: [v6('fe80::1'), v4('192.168.0.10')] })).toEqual(['192.168.0.10']);
  });
  it('drops loopback, link-local and IPv6', () => {
    expect(pickLanAddresses({ Ethernet: [v4('169.254.3.4'), v6('fd00::1')], lo: [v4('127.0.0.1', true)] })).toEqual([]);
  });
  it('macOS tunnels and bridges are skipped', () => {
    expect(pickLanAddresses({ utun3: [v4('10.8.0.2')], bridge100: [v4('192.168.64.1')], awdl0: [v4('169.254.1.1')], en1: [v4('192.168.50.249')] })).toEqual(['192.168.50.249']);
  });
  it('Windows: VirtualBox, VMware, Hyper-V/WSL and VPN adapters are skipped, Wi-Fi first', () => {
    const ifs = {
      'vEthernet (WSL)': [v4('172.28.64.1')],
      'VirtualBox Host-Only Network': [v4('192.168.56.1')],
      'VMware Network Adapter VMnet8': [v4('192.168.233.1')],
      'OpenVPN TAP-Windows Adapter': [v4('10.9.0.6')],
      'Wi-Fi': [v4('192.168.0.23')],
    };
    expect(pickLanAddresses(ifs)).toEqual(['192.168.0.23']);
  });
  it('Linux: docker and bridges are skipped', () => {
    expect(pickLanAddresses({ docker0: [v4('172.17.0.1')], 'br-1234': [v4('172.18.0.1')], virbr0: [v4('192.168.122.1')], wlp3s0: [v4('192.168.1.77')] })).toEqual(['192.168.1.77']);
  });
  it('several real adapters: 192.168 first, then 10.x, then 172.16-31, then the rest', () => {
    const ifs = { eth1: [v4('203.0.113.5')], eth2: [v4('172.20.1.1')], eth3: [v4('10.0.0.8')], eth0: [v4('192.168.1.2')] };
    expect(pickLanAddresses(ifs)).toEqual(['192.168.1.2', '10.0.0.8', '172.20.1.1', '203.0.113.5']);
  });
  it('same rank keeps the adapters\' own order', () => {
    expect(pickLanAddresses({ en0: [v4('192.168.1.5')], en1: [v4('192.168.2.5')] })).toEqual(['192.168.1.5', '192.168.2.5']);
  });
});
