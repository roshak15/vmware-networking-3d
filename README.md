# Multi-Hypervisor & Container Networking — 3D Simulátor

Interaktivní **4vrstvý 3D simulátor** síťování hypervizorů a kontejnerů podle oficiálních specifikací **VMware Workstation Pro**, **Microsoft Hyper-V** a **Linux KVM / libvirt** s podporou kontejnerů **Docker**, **Podman** a **LXC**.

- **Živá aplikace (GitHub Pages):** https://roshak15.github.io/vmware-networking-3d/
- **Dashboard všech podprojektů:** https://roshak15.github.io/3d-lab-dashboard/

## Co aplikace umí

1. **Přepínač 3 hypervizorů (live 3D + OUI MAC + Editor + Matice):**
   - **VMware Workstation Pro (`00:0C:29`)**: `Bridged (VMnet0)`, `NAT (VMnet8)`, `Host-Only (VMnet1)`, `Custom (VMnet2)`, `LAN Segment (LAN-Lab-A)`, `Disconnected`.
   - **Microsoft Hyper-V (`00:15:5D`)**: `External Switch` (`AllowManagementOS` přepínač), `Default Switch (WinNAT + HNS 172.24.160.0/20)`, `Internal Switch` (`New-NetNat` + `Add-NetNatStaticMapping`), `Private Switch`, `Private VLAN 10`, `Not Connected`.
   - **Linux KVM / libvirt (`52:54:00`)**: `Host Bridge (br0)`, `NAT (virbr0 192.168.122.0/24)`, `Routed (virbr1 192.168.130.0/24)` bez NATu s přepínačem zpětné statické routy na LAN routeru, `Isolated (virbr2)`, `Macvtap (eth0)` (`bridge` / `vepa` / `private` + kernel block `VM ↔ Host`), `Link State: Down`.
2. **4. vrstva: Kontejnery nad Linux VM (`Docker` / `Podman` / `LXC`, až 4 na VM):**
   - Nový 3D model `assets/models/container_unit.glb` (`61.3 KB`, bez `KHR_materials_transmission`) s živým OLED displejem mapování portů (`VM :port → CT :port/proto`), micro-bridge lištou a fialovým wireframe rámem pro sdílený **Podman Pod**.
   - Validace Windows VM (blokace nativního LXC a upozornění na WSL2 Nested Virtualization pro Docker/Podman).
3. **Boční konfigurátor (`+ Stavět`):**
   - Záložky **Nová VM** (`max 6`) a **Nový Kontejner** s presety, mapováním portů, **živou kontrolou kolizí (`EADDRINUSE`)**, kontrolou Podman Rootless portů `< 1024`, kontrolou kolize uvnitř Podu (`127.0.0.1`), jednoklikovou opravou na navrhovaný volný port a **živým náhledem CLI příkazů** (`.vmx` / PowerShell / `virt-install` / `docker` / `podman` / `lxc-create`) s tlačítkem **Kopírovat**.
4. **3D simulace paketů a 2-úrovňového DNAT:**
   - Zkus např. `LAN NAS → CT: nginx-web` na portu `8080` s vypnutým vs. zapnutým Port Forwardingem, KVM `Routed` bez statické routy, `Macvtap` kernel block nebo `Podman Pod` komunikaci přes `127.0.0.1`.

## Technická architektura

- `js/state/hypervisorProfiles.js` — kompletní definice profilů VMware, Hyper-V, KVM a runtimů Docker/Podman/LXC.
- `js/state/networkStore.js` — deterministický state store, validace kolizí portů a generátor CLI příkazů.
- `js/sim/packetRouter.js` — 4vrstvý L2/L3/L4 router včetně 2-úrovňového DNAT (`Host → VM → CT`).
- `js/scene/canvasTextures.js` — dynamické `CanvasTexture` (`flipY = false`) pro Host deck, vSwitche, VM a kontejnery.
- `js/scene/sceneBuilder.js` — Three.js scéna, 4vrstvé rozmístění bez kolizí, micro-bridge lišty a `camera.setViewOffset`.
- `js/ui/builderController.js` & `js/ui/uiController.js` — boční konfigurátor, inspektor, kontextový editor a dynamická matice.
- `scripts/` — generátor textur a Blender 4.5 LTS / Colab GPU pipeline (`container_unit.glb` a 4vrstvý `hero_vmware_arch.webp`).
