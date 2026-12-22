/* HexRush 极速光轨 · 手机竞速手柄可选运行时配置
 * 优先级：URL 参数 ?ws=... > 本文件 wsBase > 默认值（wss://<当前主机名>:9443/ws）
 * wsBase 取值示例：
 *   ''                              → wss://<页面主机名>:9443/ws（正式网关，默认）
 *   'same'                          → 与页面同源同端口的 /ws（本地 mock 服务端联调）
 *   'wss://192.168.1.10:9443/ws'    → 指定网关地址
 * inputHz：输入发送频率（默认 30，协议约定范围 20~60，仅调试需要修改）
 */
window.CONTROLLER_CONFIG = {
  wsBase: '',
  inputHz: 30
};
