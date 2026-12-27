'use strict';
'require view';
'require fs';
'require ui';

function isValidIPv4(ip) {
	if (!ip || typeof ip !== 'string') return false;
	var parts = ip.trim().split('.');
	if (parts.length !== 4) return false;
	for (var i = 0; i < 4; i++) {
		if (!/^\d+$/.test(parts[i])) return false;
		var n = parseInt(parts[i], 10);
		if (n < 0 || n > 255) return false;
	}
	return true;
}

function suggestBypassIP(currentIp) {
	if (!isValidIPv4(currentIp)) return '192.168.1.2';
	var p = currentIp.split('.');
	if (p[3] === '1') return p[0] + '.' + p[1] + '.' + p[2] + '.2';
	return currentIp;
}

function suggestGateway(currentIp, currentGw) {
	if (isValidIPv4(currentGw)) return currentGw;
	if (!isValidIPv4(currentIp)) return '192.168.1.1';
	var p = currentIp.split('.');
	return p[0] + '.' + p[1] + '.' + p[2] + '.1';
}

return view.extend({
	load: function() {
		return fs.exec('/usr/bin/router-mode', ['status', '--json']).then(function(res) {
			if (res && res.code === 0 && res.stdout) {
				try {
					return JSON.parse(res.stdout);
				} catch (e) {
					return { error: '状态解析失败: ' + e.message };
				}
			}
			return { error: (res && res.stderr) ? res.stderr : '无法读取当前模式状态' };
		});
	},

	render: function(st) {
		if (!st || st.error) {
			return E('div', { 'class': 'cbi-map' }, [
				E('h2', {}, '主路由 / 旁路由模式切换'),
				E('div', { 'class': 'alert-message warning' }, st ? st.error : '加载失败')
			]);
		}

		var isBypass = st.mode === 'bypass';
		var defaultIp = isBypass ? st.lan_ip : suggestBypassIP(st.lan_ip);
		var defaultGw = suggestGateway(st.lan_ip, st.gateway);
		var defaultMask = st.netmask || '255.255.255.0';
		var defaultDns = st.dns ? st.dns.split(/\s+/)[0] : defaultGw;
		var openboxUrl = 'http://' + (st.lan_ip || location.hostname) + ':' + (st.openbox_port || '3036');

		var ipInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'value': defaultIp,
			'placeholder': '例如 192.168.1.2'
		});
		var gwInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'value': defaultGw,
			'placeholder': '例如 192.168.1.1'
		});
		var maskInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'value': defaultMask,
			'placeholder': '255.255.255.0'
		});
		var dnsInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'value': defaultDns,
			'placeholder': '留空默认使用主路由网关'
		});
		var dhcpSelect = E('select', { 'class': 'cbi-input-select' }, [
			E('option', { 'value': '0', 'selected': (isBypass && st.dhcp_enabled === 1) ? null : 'selected' }, '关闭 DHCP（推荐：由主路由分配，终端手动指网关）'),
			E('option', { 'value': '1', 'selected': (isBypass && st.dhcp_enabled === 1) ? 'selected' : null }, '开启 DHCP（由旁路由接管，请务必先关闭主路由 DHCP）')
		]);
		var portsSelect = E('select', { 'class': 'cbi-input-select' }, [
			E('option', { 'value': '1', 'selected': 'selected' }, '将所有物理网口桥接进 LAN（插任意网口均可）'),
			E('option', { 'value': '0' }, '保持当前 br-lan 网口绑定不变')
		]);

		var mainIpInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'value': '192.168.1.1',
			'placeholder': '192.168.1.1'
		});

		var applyBypassBtn = E('button', {
			'class': 'btn cbi-button cbi-button-apply',
			'click': function() {
				var ip = ipInput.value.trim();
				var gw = gwInput.value.trim();
				var mask = maskInput.value.trim() || '255.255.255.0';
				var dns = dnsInput.value.trim() || gw;
				var dhcp = dhcpSelect.value;
				var allPorts = portsSelect.value;

				if (!isValidIPv4(ip)) {
					ui.addNotification(null, E('p', '旁路由 IP 地址格式无效'), 'error');
					return;
				}
				if (!isValidIPv4(gw)) {
					ui.addNotification(null, E('p', '主路由网关地址格式无效'), 'error');
					return;
				}
				if (ip === gw) {
					ui.addNotification(null, E('p', '旁路由 IP 不能与主路由网关相同'), 'error');
					return;
				}
				if (!isValidIPv4(mask) || !isValidIPv4(dns)) {
					ui.addNotification(null, E('p', '子网掩码或 DNS 地址格式无效'), 'error');
					return;
				}

				ui.showModal('确认切换为旁路由模式', [
					E('p', {}, '即将应用旁路由配置并重载网络服务：'),
					E('ul', {}, [
						E('li', {}, '旁路由 LAN IP：' + ip + ' / ' + mask),
						E('li', {}, '主路由网关 / DNS：' + gw + ' / ' + dns),
						E('li', {}, 'LAN DHCP：' + (dhcp === '1' ? '由旁路由接管（请关闭主路由 DHCP）' : '已关闭')),
						E('li', {}, 'LAN 防火墙 IP 动态伪装（Open-Box 必需）：开启，并禁用 WAN 接口')
					]),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': ui.hideModal }, '取消'),
						' ',
						E('button', {
							'class': 'btn cbi-button-action',
							'click': function() {
								ui.hideModal();
								fs.exec('/usr/bin/router-mode', [
									'bypass', ip, gw,
									'--netmask', mask,
									'--dns', dns,
									'--dhcp', dhcp,
									'--all-ports', allPorts,
									'--async'
								]).then(function(r) {
									if (r.code !== 0) {
										ui.addNotification(null, E('p', '切换失败：' + (r.stderr || r.stdout)), 'error');
										return;
									}
									var newUrl = 'http://' + ip + '/';
									ui.showModal('正在应用旁路由配置...', [
										E('p', {}, '配置已写入，网络将在 2 秒后重载。'),
										E('p', {}, [
											'请将软路由接入主路由局域网，然后访问新地址：',
											E('a', { 'href': newUrl }, newUrl)
										]),
										E('div', { 'class': 'right' }, [
											E('a', { 'class': 'btn cbi-button-apply', 'href': newUrl }, '前往新后台地址')
										])
									]);
								});
							}
						}, '确认切换')
					])
				]);
			}
		}, '应用旁路由模式');

		var applyMainBtn = E('button', {
			'class': 'btn cbi-button cbi-button-reset',
			'click': function() {
				var targetIp = mainIpInput.value.trim();
				if (targetIp && !isValidIPv4(targetIp)) {
					ui.addNotification(null, E('p', '主路由 LAN IP 格式无效'), 'error');
					return;
				}
				ui.showModal('确认恢复为主路由模式', [
					E('p', {}, '将恢复主路由网络、WAN 接口与 DHCP 配置（LAN IP：' + (targetIp || '原备份地址') + '）。'),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', 'click': ui.hideModal }, '取消'),
						' ',
						E('button', {
							'class': 'btn cbi-button-action',
							'click': function() {
								ui.hideModal();
								var args = ['main', '--async'];
								if (targetIp) {
									args.push('--ip', targetIp);
								}
								fs.exec('/usr/bin/router-mode', args).then(function(r) {
									if (r.code !== 0) {
										ui.addNotification(null, E('p', '恢复失败：' + (r.stderr || r.stdout)), 'error');
										return;
									}
									var newUrl = 'http://' + (targetIp || '192.168.1.1') + '/';
									ui.showModal('正在恢复主路由模式...', [
										E('p', {}, '配置已恢复，网络将在 2 秒后重载。'),
										E('p', {}, [
											'请访问：',
											E('a', { 'href': newUrl }, newUrl)
										])
									]);
								});
							}
						}, '确认恢复')
					])
				]);
			}
		}, '恢复主路由模式');

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, '主路由 / 旁路由模式切换'),
			E('div', { 'class': 'cbi-map-descr' }, '一键在「主路由模式」与「旁路由（单臂网关）模式」间切换，自动适配 Open-Box（LAN 伪装）与猫点饭主题仪表盘。也可通过 SSH/终端执行 router-mode 命令切换。'),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, '当前状态'),
				E('table', { 'class': 'table' }, [
					E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left', 'width': '30%' }, '当前模式'),
						E('td', { 'class': 'td left' }, E('strong', {}, isBypass ? '旁路由模式 (Bypass)' : '主路由模式 (Main)'))
					]),
					E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left' }, 'LAN IP / 掩码'),
						E('td', { 'class': 'td left' }, (st.lan_ip || '-') + ' / ' + (st.netmask || '-'))
					]),
					E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left' }, '默认网关 / DNS'),
						E('td', { 'class': 'td left' }, (st.gateway || '无') + ' / ' + (st.dns || '自动'))
					]),
					E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left' }, 'LAN DHCP / 伪装 NAT'),
						E('td', { 'class': 'td left' }, (st.dhcp_enabled ? 'DHCP 开启' : 'DHCP 关闭') + ' · ' + (st.lan_masq ? 'IP 动态伪装已开' : 'IP 动态伪装已关'))
					]),
					E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left' }, '物理网口 / br-lan 成员'),
						E('td', { 'class': 'td left' }, (st.phys_ports || '-') + ' （当前桥接：' + (st.br_ports || '默认') + '）')
					]),
					E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left' }, 'Open-Box 面板'),
						E('td', { 'class': 'td left' }, [
							E('a', { 'href': openboxUrl, 'target': '_blank', 'rel': 'noopener' }, openboxUrl),
							' （' + (st.openbox_panel_running ? '运行中' : '未运行') + '）'
						])
					])
				])
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, '切换为旁路由模式'),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, '旁路由 IP 地址'),
					E('div', { 'class': 'cbi-value-field' }, [ipInput, E('div', { 'class': 'cbi-value-description' }, '与主路由同一网段且未被占用的静态 IP')])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, '主路由网关 IP'),
					E('div', { 'class': 'cbi-value-field' }, [gwInput, E('div', { 'class': 'cbi-value-description' }, '主路由器的管理地址（如 192.168.1.1 或 192.168.31.1）')])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, '子网掩码'),
					E('div', { 'class': 'cbi-value-field' }, maskInput)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, '上游 DNS'),
					E('div', { 'class': 'cbi-value-field' }, dnsInput)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, 'LAN DHCP 策略'),
					E('div', { 'class': 'cbi-value-field' }, dhcpSelect)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, '网口桥接策略'),
					E('div', { 'class': 'cbi-value-field' }, portsSelect)
				]),
				E('div', { 'class': 'cbi-page-actions' }, applyBypassBtn)
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, '恢复为主路由模式'),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, '主路由 LAN IP'),
					E('div', { 'class': 'cbi-value-field' }, [mainIpInput, E('div', { 'class': 'cbi-value-description' }, '恢复原始 WAN/DHCP/防火墙配置并设置该 LAN 地址')])
				]),
				E('div', { 'class': 'cbi-page-actions' }, applyMainBtn)
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
