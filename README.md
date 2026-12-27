# ImmortalWrt x86_64 极简旁路由定制固件

基于官方 **ImmortalWrt 25.12.2** ImageBuilder 构建（GitHub Actions 约 3~5 分钟出包），主打**稳定、低占用、无 Docker / NAS 冗余组件**，开箱内置：

- **主题与仪表盘**：[huladabang/luci-theme-maofan](https://github.com/huladabang/luci-theme-maofan)（猫点饭主题，默认启用，自动适配旁路由单臂模式，附 `maofan-stun` 与 `nlbwmon`）
- **透明代理**：[liandu2024/Open-Box](https://github.com/liandu2024/Open-Box)（完整包，内置 `sing-box`/`mihomo` 双内核及 Geo 数据，默认面板端口 `3036`）
- **主路由 / 旁路由一键切换**：支持 **Web 界面**与 **SSH 命令行**双向无痛切换，切换旁路由时自动开启 LAN 区域 IP 动态伪装（满足 Open-Box 旁路由要求）并桥接所有物理网口
- **物理机 x86 网卡驱动全覆盖**：Intel (`e1000e` / `igb` / `igc` 2.5G / `ixgbe` / `i40e`)、Realtek (`r8168` / `r8125` 2.5G / `r8126` 5G)、USB 网卡 (`rtl8152` / `ax88179`)、CPU 温度传感器 (`coretemp` / `nct6775` / `lm-sensors`)、BBR、`irqbalance`、`ttyd` 网页终端
- **开箱大分区**：RootFS 默认 `1024 MB`（SquashFS，支持重置与后续 Open-Box/主题在线升级），同时产出 **UEFI** 与 **Legacy BIOS** 双镜像

---

## 刷机与快速上手

1. 到本仓库右侧 **Releases** 下载最新镜像：
   - **UEFI 启动（推荐，现代 x86 软路由）**：`*-squashfs-combined-efi.img.gz`
   - **传统 BIOS 启动**：`*-squashfs-combined.img.gz`
2. 用 Rufus / balenaEtcher 将镜像写入 U 盘或软路由系统盘。
3. 开机后用网线直连软路由，浏览器访问 `http://192.168.1.1/`（用户 `root`，初始密码为空）。

### 切换为主路由 / 旁路由模式

#### 方式一：Web 界面一键切换（推荐）
进入 LuCI 后台：**网络 → 模式切换**
- 填写**旁路由 IP**（如 `192.168.1.2`）和**主路由网关**（如 `192.168.1.1`）
- 选择 DHCP 策略（默认关闭 DHCP，由主路由分配；或勾选由旁路由接管 DHCP）
- 点击「**应用旁路由模式**」，自动完成：禁用 WAN/WAN6、全部物理网口桥接进 LAN、关闭 DHCPv6/RA、开启 LAN 区域 IP 动态伪装与 MSS 钳制
- 需要恢复主路由时，点击「**恢复主路由模式**」即可还原初始备份配置

#### 方式二：命令行切换（SSH 或 `系统 → 终端`）
```sh
# 查看当前模式与网络状态
router-mode status

# 切换为旁路由（IP 192.168.1.2，主路由 192.168.1.1，关闭 DHCP）
router-mode bypass 192.168.1.2 192.168.1.1

# 切换为旁路由并由旁路由接管 DHCP（请先关闭主路由 DHCP）
router-mode bypass 192.168.1.2 192.168.1.1 --dhcp 1

# 一键恢复为主路由模式
router-mode main
```

### Open-Box 使用与后续更新
- 浏览器打开 `http://<路由器IP>:3036` 即可设置首次管理密码并配置订阅与分流（开机仅自启面板，配置好节点后再手动启动代理内核）。
- 两款插件均按官方结构完整部署，后续可直接在各自 Web 界面内在线更新，或通过命令行 `open-box update` 升级。

---

## 手动触发自定义构建

进入 GitHub 仓库的 **Actions → Build Minimal ImmortalWrt x86_64 Firmware → Run workflow**，可按需修改参数重新打包：
- `immortalwrt_version`：ImmortalWrt 正式版本号（默认 `25.12.2`）
- `rootfs_size_mb`：根分区容量（默认 `1024` MB）
- `openbox_port`：Open-Box 面板端口（默认 `3036`）
- `preset_mode` / `preset_lan_ip` / `preset_gateway`：可选直接把旁路由 IP 和网关预置进固件
- `extra_packages`：可选追加包（例如虚拟机可填 `qemu-ga` 或 `open-vm-tools`）
