# RAVU-Lite-AR r3

Source: https://github.com/bjin/mpv-prescalers
Revision: b3f0a59d68f33b7162051ea5970a5169558f0ea2
Original file: gather/ravu-lite-ar-r3.hook
License: LGPL-3.0-or-later. See LICENSE.LGPL-3.0 and LICENSE.GPL-3.0.

The shader is distributed without functional modifications, including its embedded
lookup texture. It runs on the luma plane during upscaling and includes antirringing.
The native player loads it from the shaders directory next to the executable.
The existing FSRCNNX and SSimSuperRes profiles retain their original locations.
