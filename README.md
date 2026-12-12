# 条带取证台

两处实验站可以把同一组人工灰度条带交给本地测量内核，保存每个像素的执行观测，并核对定位差异。全部示例都是合成数据，仅供软件一致性实验。运行环境为 Linux 和 Node.js 24.22.2，使用内置 WebAssembly、SQLite 和测试运行器。

## 运行

```sh
npm test
npm run build
npm run demo
node bin/demo.js mask
node bin/demo.js lost
node bin/desk.js lab.sqlite
```

构建命令检查所有 JavaScript 文件语法，加载和编译测量内核并显示构建摘要。演示使用内存库，样本名可选 clear、noise、mask、shift、lost、double。演示的人工签收仅适用于已知合成样本。长期保存时请使用独立的本地 SQLite 路径。所有命令均可离线执行。

## 从两站采集到取证

柜台从标准输入读取每行一个 JSON 对象，逐行返回 sequence、ok 和 result 或 error。以下四行可直接输入。每次新实验使用新研究号。

```json
{"op":"open","study":"plate","request":"first","toleranceUm":30}
{"op":"record","study":"plate","revision":1,"request":"west","replaces":null,"exposure":{"study":"plate","site":"W","role":"reference","run":"r1","pitchUm":100,"floor":20,"rows":[{"key":"p","pixels":[30,100,30]}]}}
{"op":"record","study":"plate","revision":2,"request":"east","replaces":null,"exposure":{"study":"plate","site":"E","role":"trial","run":"r2","pitchUm":100,"floor":20,"rows":[{"key":"p","pixels":[255,100,255]}]}}
{"op":"explain","study":"plate","revision":3,"key":"p"}
```

示例中两站坐标相同。遮挡改变了贡献像素，复核员可用 trace 查看输入与回调的字节偏移，再用 rule 记录决定。输入标识可含字母、数字、点、下划线和连字符，首位限字母或数字，最长 48 个字符。相同研究内运行号唯一。两站使用不同站号、相同宽度和条带标识集合，行顺序可以不同。

| 操作 | 所需字段与结果 |
| --- | --- |
| capture | exposure，生成 Base64 的 packet 及已回放的 proof |
| inspect | packet，完整核验后返回构建、链尾、文件摘要和各行观测 |
| open | study、request、toleranceUm，容差为 0 至 50000000 整数微米 |
| record / attach | study、revision、request、replaces，另带 exposure 或 packet。首次交件 replaces 为 null，换件时填写当前角色原件的 hash |
| status / history / timeline | study，依次查询现况、事件历史、原件在柜区间。区间含起始版本，止于替换前 |
| version | study、revision，历史全量结论和链尾 |
| changes | study、from、to，按先后版本比较来源、受影响条带与复核变化 |
| list | phase、after、limit，研究号升序，从空串起翻页，每页 1 至 100 项 |
| trace | study、revision、role、key、start、length，从零开始的连续 1 至 256 个位置 |
| explain | study、revision、key，按位置对照两侧执行分段、各段贡献、差异与复核 |
| rule | study、revision、request、token、key、reviewer、verdict、reason。接受用 accept，退回用 reject，须有 1 至 300 字单行说明 |
| seal | study、revision、request、token、issuer，提交当前已就绪的结论 |
| issue | study，导出完整已封存的 bundle，含原件、历史和 receipt |
| audit / restore | bundle、receipt，核对可信渠道另存的凭据，复算全链。restore 向空研究恢复，已有同一历史时返回原链尾 |

写入带上一次读取的 revision 和唯一 request。重发相同操作返回原版本回执。并发写入中失去当前版本的请求需先读取新状态。token 取自对照完成后的 status。柜台按 collecting、blocked、review、rejected、ready、sealed 跟踪进度。缺测优先阻断，拒绝决定须换件后再复核。换件会让整对原签收失效。既有封存只读。

## 观测口径

每次采集 1 至 256 行，每行 1 至 4096 个八位样本。255 表示遮挡。测量内核在固定一页线性内存内扫描。可见样本高于 floor（0 至 253）时以超出部分为权重，位置从零开始。标尺 pitchUm 为每像素 1 至 10000 整数微米。定位使用加权重心，展示四舍五入到微米。距离在舍入前比较，等于容差时属于范围内。分支切换、距离超限或标尺不一致均须复核。没有有效响应时无法定位。各区间均含起点、不含末端。

SWB1 包从四字节标识开始，后跟带长度的规范 JSON 头和 32 字节 SHA-256。各帧包含从零开始的行序号、带长度的 UTF-8 行标识、原始像素、按位置排列的观测字节对（采样值、实际权重）、总权重和一阶矩。长度、序号及累计值均为小端无符号 32 位。帧体前有长度，随后是前一摘要与本帧含长度字节串的联合摘要。头部与帧均参与校验。取证台只加载内置测量程序，重新执行并独立核对分支和积分。文件散列用于内容比对，交接凭据的可信来源由实验站另行保障。
