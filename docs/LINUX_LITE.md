# AniManga Studio · Linux Lite

Linux Lite runs Prisma and the video renderer as two user services. Open the library on the laptop or pair a compatible client on the same trusted network. FFmpeg renders the selected episode in the background without capturing the desktop.

**Perfil probado:** Arch Linux con Hyprland, Core i5-12500H y RTX 3050 de 4 GB. Para transmitir, empieza con A+A M. Usa VL ligero con el portátil enchufado y vuelve a M si se agota el búfer. El cliente Android se distribuye por separado.

## Requirements

The reference machine above is a tested configuration, not a minimum specification. Lite reduces shader work. It still needs NVIDIA drivers, Vulkan, HEVC NVENC and an FFmpeg build with libplacebo for enhanced streaming. PyTorch and its GPU dependencies can take several GB. The optional desktop launcher expects Brave. No WSL or Windows shell is required.

Install Git, Python with venv, Node.js, pnpm 9 and FFmpeg with ffprobe. Copy the GLSL files from [Anime4K](https://github.com/bloc97/Anime4K/releases) directly into `~/.config/mpv/shaders/`. Keep the original Anime4K_ filenames. The renderer uses Clamp Highlights, Restore and Upscale CNN variants M, S and VL, and both AutoDownscalePre passes.

## Install / Instalación

For a fresh install, use the branch below. With the prebuilt Linux Lite ZIP, extract its contents to the same directory and skip the clone and both pnpm commands. Back up an existing installation and its data directory first.

```bash
mkdir -p ~/apps
git clone --branch feature/linux-server https://github.com/RoierOc/AniManga_Studio.git ~/apps/animanga-server
cd ~/apps/animanga-server
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
bash scripts/init-env.sh
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend build
mkdir -p data/home ~/.config/systemd/user
install -m 644 deployment/animanga-{server,render}.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now animanga-server.service animanga-render.service
curl -fsS http://127.0.0.1:5111/health
```

Open http://127.0.0.1:5111 on the laptop. Use local pairing for the tablet and the laptop's LAN address on port 5103. Keep the token private. The standalone renderer listens on loopback port 5195. Check the services with `systemctl --user status animanga-{server,render}`. The renderer log is in `data/render-pc.log`.

**Red local:** el servicio abre el puerto 5103 en todas las interfaces. Limita el acceso en el cortafuegos a tu red de confianza antes de iniciarlo. Usa el emparejamiento desde el portátil. El tráfico HTTP viaja sin cifrar. No expongas estos puertos a Internet.

**Network:** restrict TCP 5103 to trusted clients before starting the services. The token travels over plain HTTP. Never forward these ports to the internet.
