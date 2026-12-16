# CVCap 2.0 第一轮互通草案

实验版主清单的 `schema` 为 `clickvideo.cvcap/2`。二进制画面沿用 CVCF 1 或已有混合 FFV1。编辑配方沿用 `clickvideo.edit/1`，采录单沿用第一版。SDK 的发布版本独立管理。

## 读写

- Node 创建时传 `formatVersion: 2`，Rust 在 finish 前调用 `use_v2`。保留 SDK 默认的第一版写入行为。录制中的 checkpoint 沿用第一版，完成时先发布配方，最后发布主清单。
- Node 和浏览器通过 `listMediaTracks(manifest)` 读取已校验的清单。Rust 使用 `manifest.list_media_tracks()`。旧素材按已有路径推断，缺失路径只标记 unknown。读取时不升级磁盘文件。第一版客户端可能拒绝新清单。
- 必填的 `timeBase` 为 `1/1000`。素材从零开始，删剪和变速在配方中表达。音频的时间位置以实际采样率换算，空缺填静音。每条已保存轨的 durationMs 为它覆盖的工程时间范围，短轨末尾视为静音。sourceSize 可选，记录开始时采集区域的物理像素，video.width 和 height 是存储像素。
- `mediaTracks` 以 id 为键，不依赖次序。主轨声明如下。screen 对混合编码引用 screenStream，配套索引与 MKV 仍由 tracks 指定。主轨必须与旧路径一致，缺失的轨道 path 为 null，durationMs 为 0。

| id | kind | role | 兼容路径 |
| --- | --- | --- | --- |
| screen | video | screen | tracks.screenStream 或 screenMkv |
| mic | audio | microphone | tracks.micAudio |
| system | audio | system | tracks.systemAudio |
| camera | video | camera | tracks.camera |

附加音频可使用独立 ID 和 microphone、system、application、narration 角色。Node 使用 `attachAudioTrack(id, role, wavPath)`。推荐 48 kHz 双声道 PCM16 WAV。主音轨增益沿用 micVolume 和 systemVolume，附加音轨默认增益 1。配方内的扩展数据放在 extensions 对象，编辑器须保留。第一轮仅支持一条屏幕轨和一条摄像头轨。

## 轨道状态

recorded、silent、interrupted 有媒体文件。silent 表示有采样但全静音，interrupted 表示保存了不完整或有中断的媒体。disabled、no-data、failed、unknown 没有媒体文件。issue 是诊断代码，atMs 是已知的首次异常位置。不得从旧素材的空字段推断权限被拒绝。设备名称和系统路径不写入设备报告。

完整结构见 [清单定义](../schemas/cvcap-manifest.schema.json)。两套运行时另行校验 ID、路径、状态、时间和别名。遇到未知主版本、冲突或重复 ID 时拒绝读取。代理预览、波形和缩放策略由应用生成，原始画面与 WAV 始终是导出依据。

## 测试

运行 `node --test tests/tracks.test.mjs`。覆盖跨语言写读、附加音轨、旧轨道推断、浏览器解码、扩展字段和非法声明。命令行生成示例可使用 `cvcap_cli generate example.cvcap cvf-tile-qoi --v2`。
