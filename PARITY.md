# Hardware verification

The fake scanner exercises the same scan, edit, and export paths as SANE. Browser tests cover the desktop and phone layouts, capture progress, and export. Physical devices are needed to verify driver and paper handling.

## Prior checks

- AirScan and HPLIP startup packages installed on ARM64.
- An AMD64 container downloaded and verified both Brother packages, registered test addresses, and served the scanner API as an unprivileged user.
- Earlier checks exercised network SANE discovery and capture against a loopback `saned` server and AirScan discovery of an HP ENVY 5000.

## Device checks to repeat

- Verify discovery and capture over a real LAN with Brother, AirScan, and HPLIP devices. Check scanner and source options, duplex page ordering, feeder recovery, and paper-sensor capture where supported.
- Inspect crop detection and export presets on real documents, including a range of paper sizes and scanner backgrounds.
- Check browser installation and touch controls on a physical phone.

For project inspiration, see the credits in the [README](README.md).
