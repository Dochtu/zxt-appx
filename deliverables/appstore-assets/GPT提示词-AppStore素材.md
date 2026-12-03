# App Store 素材 · 交给 GPT 生成的提示词

> 适用：ChatGPT（gpt-image-1）、DALL·E、即梦、可灵、Midjourney
> 目标：生成「智巡通」App Store 标题素材与搜索结果素材的**背景与主体层**

---

## 一、为什么建议"只生成背景，文字后期加"

| 问题 | 实际情况 |
|---|---|
| 中文渲染 | 图像模型对 6 字以上中文几乎必错字、缺笔画、结构崩坏。让 GPT 写"校园安全，一码闭环"十次有九次是废图 |
| 输出尺寸 | GPT 最大 1536×1024（3:2）。App Store 标题位要 3840×1646（21:9），比例和像素都不对 |
| 安全区 | 模型不理解"中央 1646×661 内不能裁"，会把主体铺满画面 |
| 品牌字体 | 文字需用思源黑体 / 苹方精确排版，模型无法保证 |

**结论**：GPT 负责"氛围与主体"，文字与尺寸由后期处理。这样出图率最高，也最容易复用。

---

## 二、提示词 1｜标题位（21:9 超宽幅）

> 直接整段复制。英文对图像模型的理解度最高，效果稳定。

```
Ultra-wide App Store product page header artwork, panoramic 21:9 composition, cinematic enterprise software aesthetic.

BACKGROUND: deep navy gradient from #050F24 at the top to #040E22 at the bottom, with a large soft radial glow of electric blue #1C6CE8 centered slightly above the middle of the frame. A second, fainter teal glow #12AC92 in the upper right corner.

STRUCTURE: one very thin glowing elliptical ring (2px stroke, color fading from teal #4FD9B2 into blue #6FB2FF) encircles the center of the frame, subtly implying a closed feedback loop. Three concentric rings of decreasing opacity. Faint 1px grid lines across the whole canvas, masked to fade out toward the edges.

BOTTOM EDGE: a dark silhouette skyline of a school campus sitting low along the bottom — one taller central clock tower with a small teal pennant, flanked by blocky academic buildings with grid-like windows. Rooftops carry a faint teal rim light. A few scattered windows glow dim blue. The whole skyline sinks into night fog at the very bottom edge.

NEGATIVE SPACE: the center of the image must be deliberately dark, empty and clean. Reserve the middle 45% of the width and middle 40% of the height as an empty area for a large headline. Do not place any object, building, particle or highlight inside that zone.

STYLE: premium, restrained, minimal, lots of breathing room. Subtle film grain. A few floating dust particles. No clutter.

CONSTRAINTS: no text, no letters, no numbers, no logos, no device frames, no people, no UI screenshots, no lens flare, no color banding.

If your canvas cannot output a true 21:9 ratio, generate the widest possible landscape image and keep the horizon and skyline pushed to the very bottom of the frame, so the image can later be extended horizontally without breaking the composition.
```

---

## 三、提示词 2｜搜索结果位（3:2）

> 与标题位同源，但画幅更方、天际线更高、中央留白更大（因为搜索位文字更大更少）。

```
App Store search results creative asset, 3:2 landscape composition, same visual language as a deep navy enterprise app header.

BACKGROUND: deep navy vertical gradient, #050F24 to #040E22, with a broad soft radial glow of electric blue #1C6CE8 behind the center, and a faint teal #12AC92 bloom in the upper right.

STRUCTURE: three concentric, very thin glowing elliptical rings (teal #4FD9B2 blending into blue #6FB2FF, stroke 2px) frame the center of the canvas, reading as a closed loop. Faint 1px grid lines fading out radially from the center.

BOTTOM THIRD: a more complete, taller silhouette skyline of a school campus — a prominent central clock tower with a teal pennant, flanked by academic buildings with regular window grids, all in dark navy with faint teal rim light on rooftops and a handful of glowing windows. Night fog at the base.

NEGATIVE SPACE: the central band of the image must stay dark, empty and uncluttered — reserve a wide horizontal empty zone in the middle for a single large headline. Nothing decorative inside it.

STYLE: premium, restrained, minimal, cinematic night mood. Subtle grain and dust particles.

CONSTRAINTS: no text, no letters, no numbers, no logos, no device frames, no people, no UI screenshots, no lens flare.
```

---

## 四、提示词 3｜中文版（给即梦 / 可灵 / 通义万相等国内模型）

```
一张超宽幅（21:9）App Store 产品页顶部素材，高级感、克制的企业级视觉风格。

背景：深海军蓝垂直渐变，顶部 #050F24 到底部 #040E22；画面中心偏上有一大片柔和的电光蓝 #1C6CE8 径向光晕，右上角有一抹很淡的青绿 #12AC92 辉光。

结构：一组三层同心椭圆光环，线条极细（2px），颜色由青绿 #4FD9B2 过渡到亮蓝 #6FB2FF，环绕画面中央，暗示"闭环"。背景铺一层极细的 1px 网格线，向四周逐渐淡出。

画面底部：一条低调的校园建筑剪影天际线，位于画面最下方——中央是一座略高的钟楼，顶部有一面小旗，两侧是方正的教学楼，楼体上有规则排列的窗格。屋顶边缘有一道很淡的青绿轮廓光，零星几扇窗透出微弱的蓝光，最底部沉入夜雾。

中心留白：画面正中间必须是干净、偏暗的空白区域，宽度中间 45%、高度中间 40% 内不要放任何物体、灯光或装饰，这块留给后期叠加的大标题。

风格：高级、安静、留白充足，轻微胶片颗粒，几粒悬浮光尘。

禁止出现：任何文字、字母、数字、Logo、手机外框、人物、界面截图、镜头光晕、色彩断层。
```

---

## 五、拿到图之后必须做的三件事

### 1. 补足比例（关键）

GPT 输出 1536×1024（3:2），而标题位需要 21:9。

- 在**同一对话**里继续要求："Extend this image horizontally into an ultra-wide 21:9 panorama, keep the skyline and glow exactly as they are, only continue the gradient and grid into the new areas."
- 或用 Photoshop「生成式扩展 / 内容识别填充」向左右补
- **不要用裁切**得到 21:9——那会切掉 35% 的高度，天际线全丢

### 2. 放大到目标尺寸

| 版位 | 目标尺寸 | 做法 |
|---|---|---|
| 标题位 | 3840 × 1646 | Topaz Gigapixel / Real-ESRGAN / PS「保留细节 2.0」放大 |
| 搜索结果位 | 3840 × 2560 | 同上 |

深色渐变图放大容易出色带（banding），放大后加一层 2–3% 的噪点可有效掩盖。

### 3. 叠加文字并校验安全区

| 版位 | 安全区（居中） |
|---|---|
| 标题位 3840×1646 | 1646 × 661 |
| 搜索位 3840×2560 | 2168 × 1030 |

文字字体建议：思源黑体 / Noto Sans SC，字重 700–800，主标题白色 + 一处青绿强调（#4FD9B2 或 #5FE6C0）。

叠加后务必用 App Store Connect 的预览工具逐一看 iPhone / iPad、横竖屏——预览里被裁掉的，就是会被裁掉的。

---

## 六、如果一定要让 GPT 直接写字

降低失败率的三个技巧（仍不保证成功）：

1. **只写 4 个字**，例如「一码闭环」。6 字以上失败率陡增
2. 提示词里逐字拆开："Render exactly these four Chinese characters: 一 码 闭 环. No other text."
3. 出图后逐字核对笔画，错一处就重生成——**不要试图局部修字**，模型会把整片区域画糊

即便如此，品牌主视觉建议仍由后期排版完成：文字一旦变形，素材会显得廉价，反而拉低转化。

---

## 七、配套文件

本目录下的 `src/header-A.html`、`src/search-A.html` 是可编辑源文件。若你想直接用现成版式，改文案后重跑一条命令即可得到精确尺寸的成品，无需走 GPT 这条路：

```bash
chrome --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=1 --window-size=3840,1646 \
  --screenshot="out.png" "file:///.../src/header-A.html"
```
