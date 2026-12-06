# 解析批注方案（欧拉讲题式下半屏）

> 2026-12-04。状态：**方案已定，未接生产**。
> 可运行原型：`demo/annotation-prototype/index.html`（预览图同目录 `preview.png`）。
> 目标：在何解现有 KaTeX 解析里，复刻欧拉讲题下半屏的“批注式讲解”，同时不破坏旧记录、导出和手机端。

---

## 1. 结论

能做，而且不需要换渲染框架。

把截图里的效果拆成三层：

| 层级 | 元素 | 做法 | 难度 |
|---|---|---|---|
| 行内 | 蓝字、红字、红色删除线、加粗 | `span` + CSS | 低 |
| 块级 | 蓝色推导框、黄色“关键方法”卡、“关键”徽标 | `div` + CSS | 低 |
| 关系 | 右侧大括号、曲线箭头指向某一行公式 | 测量 DOM + SVG overlay | 中 |

真正难的不是 KaTeX，也不是 CSS，而是**“模型该批注哪里”**。因此不让模型输出 HTML/CSS，而是输出结构化批注，前端负责排版和画线。

三条硬约束：

1. `analysis` 纯文本继续必填，作为旧记录、搜索、复制、导出、无障碍的兜底。
2. `analysisBlocks` 可选；没有或校验失败就完全走现有 `mathHTML` / `anaHTML` 渲染。
3. 批注只允许白名单类型和样式，不能让模型注入任意 HTML。

---

## 2. 目标视觉

原型已复现：

- 标题 + “关键”徽标；
- 黑色正文 + 蓝色强调；
- 红色删除线标出错误思路；
- 红色纠正说明；
- 蓝色圆角推导框包裹一段推导；
- 蓝色标注文字 + 大括号 / 曲线箭头指向具体公式行；
- 底部黄色“关键方法”卡。

对应截图里的四类语义：

1. **错因 / 改错**：红色删除线 + 正确思路。
2. **关键步骤**：蓝色标签指向某一行。
3. **方法总结**：黄色关键方法卡。
4. **分组说明**：大括号覆盖连续几行，标签说明这一段在做什么。

---

## 3. 现有链路

- `solver/solver.js`
  - `mathHTML(text)`：把文本里的 `$...$` / `$$...$$` / `\[...\]` / `\(...\)` 转成 KaTeX。
  - `anaHTML` / `anaSplit`：把 `analysis` 按段落/选项切开。
  - `renderResult`：把结果写进 `#answer`、`#analysis`、步骤条。
- `solver/index.html`
  - `#ansCard` → `#answer`
  - `#anaCard` → `#analysis`
- `solver/core.js`
  - `validateResult` / `normalizeResult`：模型 JSON 的校验、归一化、字段白名单。
- `solver/prompt.txt` / `solver/prompt-rules.md`
  - 模型输出规范；新增字段必须同步这里。
- `solver/mobile-sheet.js` / `solver/mobile.css`
  - 手机端解析浮层；批注布局要兼容窄屏。

当前 `analysis` 只是纯文本 + 行内公式，没有批注语义、锚点或箭头布局。

---

## 4. 数据模型

在现有 `answer` / `analysis` / `subQuestions` 之外，增加可选的 `analysisBlocks`。

```json
{
  "answer": "$CD=\\frac{5}{2}=2.5$",
  "analysis": "在 Rt△ABC 中，∠C=90°，所以 AB 是斜边……",
  "analysisBlocks": [
    {
      "type": "mistake",
      "wrong": "$\\sin\\angle AEF$，得出 $EF\\perp AD$",
      "correct": "先用余弦定理求出 $EF$ 长，再由勾股定理逆定理判断"
    },
    {
      "type": "derivation",
      "title": "余弦定理求折痕长",
      "lines": [
        { "id": "l1", "tex": "EF^2 = AE^2 + AF^2" },
        { "id": "l2", "tex": "- 2AE \\cdot AF\\cos 30^\\circ" },
        { "id": "l3", "tex": "\\Rightarrow EF = 2" },
        { "id": "l4", "tex": "AE^2 + EF^2 = 12 + 4 = 16 = AF^2" },
        { "id": "l5", "tex": "\\Rightarrow EF \\perp AD" }
      ],
      "callouts": [
        { "type": "brace", "from": "l1", "to": "l3", "label": "边长代入" },
        { "type": "arrow", "to": "l4", "label": "勾股定理逆定理" }
      ]
    },
    {
      "type": "keyNote",
      "title": "关键方法",
      "text": "折痕直角靠平面边角求；折叠不变定两线，线面垂直即破局。"
    }
  ]
}
```

### 4.1 块类型

| `type` | 字段 | 说明 |
|---|---|---|
| `paragraph` | `runs[]` | 普通段落；`runs` 里可以有彩色/删除线/加粗 |
| `mistake` | `wrong`, `correct` | 错误思路 + 正确思路；`wrong` 渲染红色删除线 |
| `derivation` | `title?`, `lines[]`, `callouts[]` | 蓝色推导框 |
| `keyNote` | `title?`, `text` | 黄色关键方法卡 |

### 4.2 行内样式

`runs[]` 每项：

```json
{ "text": "直接利用正弦定理求", "style": "blue" }
```

`style` 只允许：

- `plain`
- `blue`
- `red`
- `strike-red`
- `bold`

`text` 里可以继续包含 `$...$` 行内公式，由前端交给 KaTeX。

### 4.3 推导行与批注

- `lines[]`：每行一个 `tex`，`id` 在同一个 derivation 内唯一；最多 12 行。
- `callouts[]`：
  - `brace`：`from` / `to` 必须存在，且 `from` 在 `to` 之前或相同；标签居中。
  - `arrow`：`to` 必须存在；箭头指向该行。
- 每个 derivation 最多 4 个 callout；每道题建议不超过 5 个批注。
- `label` 最多 12 个汉字，避免右侧栏放不下。

### 4.4 校验与归一化

在 `core.js` 里做，不信任模型：

1. `analysisBlocks` 不是数组 → 丢弃。
2. 未知 `type` → 丢弃该块。
3. `runs[].style` 不在白名单 → 改成 `plain`。
4. `derivation.lines` 超过 12 行 → 截断并记一次 warn。
5. `callout.from/to` 找不到 → 丢弃该 callout。
6. callout 超过 4 个 → 截断。
7. 所有 `tex` 长度限制（例如 500 字符），防止超长公式。
8. 校验失败不报错，回退 `analysis`。

`analysis` 的纯文本兜底可以由服务端从 blocks 反推；也可以要求模型同时给，前端只做一致性检查。建议前者，少让模型写一遍。

---

## 5. 渲染设计

### 5.1 DOM

```html
<div class="ana-blocks">
  <p class="ana-p">
    <span class="run-blue">直接利用正弦定理求</span>
    <span class="run-strike-red">…</span>
  </p>

  <div class="ana-mistake">
    <div class="wrong"><span class="run-strike-red">…</span></div>
    <div class="correct">…</div>
  </div>

  <div class="ana-derivation">
    <div class="d-title">余弦定理求折痕长</div>
    <div class="d-lines">
      <div class="d-line" data-id="l1"><span class="math-wrap">…</span></div>
      …
    </div>
    <svg class="d-anno" aria-hidden="true"></svg>
  </div>

  <div class="ana-keynote">
    <span class="k-title">关键方法</span>
    <span class="k-text">…</span>
  </div>
</div>
```

### 5.2 渲染入口

在 `solver.js` 增加 `renderAnalysisBlocks(result)`：

- 有合法 `analysisBlocks` → 渲染结构化 DOM。
- 否则 → 走现有 `mathHTML` / `anaHTML`。
- `renderResult` 里根据结果选择分支，不改 `#analysis` 的对外契约。

行内公式复用 `mathHTML` 的分段逻辑；`runs` 只负责包一层样式 `span`，不要在样式里再解析 Markdown。

### 5.3 括号 / 箭头

渲染后：

1. 等 `document.fonts.ready`（KaTeX 字体加载完）。
2. `requestAnimationFrame` 两次，等布局稳定。
3. 测量每一行 `.math-wrap` 的 `getBoundingClientRect()`。
4. 用 SVG overlay 画：
   - `brace`：从 `from` 行顶到 `to` 行底的右侧大括号 + 中间横线连标签。
   - `arrow`：从标签左侧到目标行右侧的三次贝塞尔曲线 + 箭头。
5. 监听：
   - `resize`
   - `orientationchange`
   - 字体加载
   - 皮肤切换
   - 步骤条展开/收起
   - 手机端半屏 ↔ 全屏
6. 所有监听统一 debounce（120ms）重排。

SVG 的 `viewBox` 用推导框的 `clientWidth/clientHeight`，不要写死坐标。

### 5.4 窄屏降级

手机端右侧只剩 80–100px，长标签会挤。规则：

- 容器宽度 ≥ 420px：右侧标签 + 箭头。
- < 420px：callout 改成公式行下方的小胶囊（`display:flex`），箭头隐藏；大括号可以保留一条 3px 竖线。
- 不把标签硬塞进 90px 右侧栏。

### 5.5 导出 / 打印

何解要导出单文件 HTML：

- 导出页复用同一个 `renderAnalysisBlocks`。
- SVG 在 `load` 后重算；或者把生成好的 `<svg>` 内联进导出 HTML。
- 打印前调用一次 `layoutAnnotations()`。
- 导出的 HTML 必须包含 KaTeX CSS 和字体；批注样式写进导出模板。

### 5.6 无障碍

- 推导框 `role="group"`，`aria-label` 用 `title`。
- 批注标签是视觉补充，不承载唯一信息；`analysis` 纯文本里要有等价说明。
- 删除线内容用 `<s>` 或 `text-decoration`，不要只靠颜色。

---

## 6. 提示词

在 `solver/prompt.txt` 的 `R-FMT` 后增加 `R-ANNO`，并在 `prompt-rules.md` 同步。

建议规则：

1. **只在有教学价值时批注**：错因、关键步骤、方法总结；不要每行都画箭头。
2. 每道题最多 3–5 个批注；每个 derivation 最多 4 个 callout。
3. `callout` 的 `to` 必须指向真实存在的 `line.id`。
4. `label` 用短名词（“边长代入”“勾股定理逆定理”“翻折全等不变性”“线面垂直性质”），不写句子。
5. `keyNote` 每道题最多 1 个，写方法口诀/迁移点，不重复答案。
6. 没有把握时不要给 `analysisBlocks`，只给 `analysis`。
7. `analysis` 与 `analysisBlocks` 的数学结论必须一致。

Few-shot 用一道 2D 题 + 一道 3D 题即可，不要塞满提示词。

---

## 7. 接入改动清单

| 文件 | 改动 |
|---|---|
| `solver/core.js` | `validateResult` 增加 `analysisBlocks` 校验、归一化、纯文本反推 |
| `solver/serve.js` | 结果字段白名单加 `analysisBlocks`（如有） |
| `solver/solver.js` | 新增 `renderAnalysisBlocks()`、`layoutAnnotations()`；`renderResult` 分支 |
| `solver/prompt.txt` | 增加 `R-ANNO` 规则 + few-shot |
| `solver/prompt-rules.md` | 同步规则文档 |
| `solver/ui.css` | 批注样式、推导框、关键方法卡、窄屏降级 |
| `solver/mobile.css` | 手机端批注布局、右侧栏降级、导出移动端 |
| `solver/mobile-sheet.js` | 半屏/全屏切换后重排批注 |
| `tools/verify.js` | 增加 `analysisBlocks` 契约检查（合法/非法/回退） |
| 导出模板 | 复用渲染函数，内联/重算 SVG |

不改桌面三栏结构，不改 `#analysis` 的 id，不改现有 `answer` 字段。

---

## 8. 验收

### 8.1 功能

- 有 `analysisBlocks`：三类块都能渲染；颜色、删除线、框、卡、箭头正确。
- 无 `analysisBlocks`：与现在完全一致。
- 非法 blocks：静默回退 `analysis`，控制台只有一条 warn。
- 多小问：每个小问的 blocks 独立，不串行。
- 旧记录：打开不报错，仍显示纯文本解析。

### 8.2 视觉

- 390×844 手机：批注不重叠、不溢出、不遮挡公式。
- 768×1024 / 桌面：右侧标签对齐公式行。
- 字体加载前后：箭头位置不漂移。
- 窗口缩放、横竖屏切换：重排后仍对齐。
- 导出 HTML：离线打开，批注与在线一致。
- 打印：不截断箭头/标签。

### 8.3 性能

- 20 行推导 + 4 个 callout：首屏渲染不超过 100ms（不含模型）。
- resize 重排不超过 16ms/帧；连续拖动不卡。
- 导出文件体积增量 < 30KB（不含字体）。

---

## 9. 工作量

| 范围 | 估计 |
|---|---|
| 行内样式 + 推导框 + 关键方法卡（无箭头） | 0.5–1 天 |
| brace/arrow SVG overlay + resize + 导出 | 1–2 天 |
| 提示词、校验、兼容、移动端、测试 | 2–3 天 |
| 可上线质量合计 | 3–5 天 |

---

## 10. 风险

1. **模型过度批注**：满屏箭头比没有更糟。用数量上限 + few-shot + “没把握就不给”兜底。
2. **布局脆弱**：箭头依赖 DOM 测量，字体/皮肤/宽度变化都会影响。必须统一重排入口，不能散落在各处。
3. **导出复杂**：SVG 是运行时生成的，导出页要么重算，要么内联；两条路都要测。
4. **数学正确性**：批注只解决“讲得清”，不解决“算得对”。现有校验和人工复核仍然需要。
5. **样式污染**：模型输出只能进白名单字段，不能进 `innerHTML` 的自由 HTML。

---

## 11. 建议上线顺序

1. 先做**错因/改错 + 关键步骤 + 关键方法卡**三种，不做大括号。
2. 观察真实题目的批注质量，再决定是否开箭头/大括号。
3. 最后接导出和手机端窄屏降级。

批注少而准，比视觉密度更重要。
