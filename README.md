# VMware Workstation Pro — 3D Simulátor virtuálních sítí

Interaktivní 3D výuková aplikace demonstrující architekturu fyzického **Host PC**, hypervizoru **VMware Workstation Pro**, virtuálních switchů (`VMnet0`, `VMnet8`, `VMnet1`, `VMnet2`, `LAN Segment`) a dynamicky přidávaných virtuálních strojů (**`VM1`–`VM6`**) nad PC podle oficiální dokumentace Broadcom / VMware Workstation Pro.

## Klíčové funkce
- **Dynamické přidávání virtuálních strojů (`+ Přidat VM`, až `VM6`):** Nové 3D VM se plynule vynoří přímo nad Host PC do 2 stupňovitých bezkolizních řad, automaticky natáhnou 3D kabel do svého virtuálního switche a zobrazí živý OLED displej (název, OS, režim sítě, IP/masku, bránu, VMware OUI MAC `00:0C:29:...` a výsledek pingu).
- **Všech 6 režimů síťového adaptéru dle VMware dokumentace:**
  - **Bridged (`VMnet0`)** vč. *Replicate physical network connection state*
  - **NAT (`VMnet8`)** vč. `VMware NAT Service` (`.2`), `VMware DHCP Service` a **Port Forwarding** (`Host :8080 → VM :80`)
  - **Host-Only (`VMnet1`)** vč. přepínače *Connect a host virtual adapter*
  - **Custom (`VMnet2`)** s nezávislými přepínači DHCP a Host Virtual Adapter
  - **LAN Segment (`LAN-Lab-A`)** – čistě L2 izolace (ukázka `APIPA 169.254.x.x` bez DHCP, statické IP i scénáře **Multi-NIC Router VM**)
  - **Disconnected** (`NO-CARRIER`, odpojený virtuální kabel)
- **Živý 3D Ping / Paket tester:** Animuje 3D paket krok za krokem s plovoucími štítky **`SRC-NAT`**, **`DNAT (Port Forwarding)`** i červenou bariérou **`✕ DROP / BLOCKED`**.
- **Otevíratelný 3D Host PC & Blender Cycles galerie:** Animovaná kouřová bočnice odkrývající základní desku, chladič CPU, 4× DDR5, GPU a fyzickou PCIe kartu `eth0` (`192.168.1.10`) + galerie Cycles `.webp` renderů a 360° MP4 animace.
