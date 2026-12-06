# 移动端「上下双窗」分屏方案

> 2026-12-04。状态：**设计方案，未改生产代码**。
> 目标：把现在 B′ 的“画布铺满 + 底部浮层”改成欧拉讲题式的上下分屏——上窗看图，下窗读解析，两窗各自独立滚动/交互，中间一条可拖分隔条。
> 可点原型：`demo/mobile-split-prototype/index.html`（同目录 `preview.png`）。

---

## 1. 一句话结论

**不要继续在浮层上修修补补，改成真正的双窗布局。**

- 上窗：固定图形视口，只放画布和画布工具；图怎么拖、怎么缩放，都不会带动下窗。
- 下窗：独立滚动容器，只放答案、解析、追问、微调、对象页；读到哪里停在哪里，不会把上图顶走。
- 中间：24px 分隔条，拖动只改比例，不改变“谁盖谁”；默认 50/50，范围约 30/70–70/30，双击回 50/50。
- 旧 B′ 浮层保留一个版本做 fallback，出问题可以一键切回。

这不是“把浮层高度固定在 50%”那么简单。关键是**两个滚动/手势上下文彻底分开**，并且**拖动分隔条时不重排画布**。

---

## 2. 现在为什么互相挤

当前 B′ 的结构：

- `#stage` 铺满主体区；
- `#rightPanel` 是盖在画布上的浮层，最高 86%，最低露出 156px 答案条；
- 浮层上移时，画布用 `--m-stage-bottom` + `transform` + `_fitVisible2D()` 补偿；
- 浮层内容区自己也能拖：滚到顶继续下拉会收浮层，没展开时上滑会先展开；
- 解析、答案、追问、微调都在同一个 `.anbody` 里滚动。

结果：

1. **覆盖关系**：半屏时浮层仍然盖住画布下半部分，画布只能往上缩，图被压成一条带。
2. **手势竞争**：下窗内容区既要滚动，又要拖浮层；边界判定复杂，容易“想滚解析却把浮层拖走”。
3. **空间竞争**：答案卡、原题卡、解析、微调、追问共用一个滚动容器，谁都想占前面，解析首屏被挤得很短。
4. **状态耦合**：`m-peek` / `m-sheet-high` / `m-sheet-full` 同时影响画布工具、题卡、答案条，改一处容易碰另一处。

欧拉讲题的做法本质上不是“浮层”，而是**两个并行的视口**。这才是我要改的方向。

---

## 3. 交互模型

### 3.1 三种页面状态

| 状态 | 布局 | 说明 |
|---|---|---|
| `home` | 全屏首页 | 收题、拍照、最近记录；不分屏 |
| `solving` | 上下双窗 | 上窗显示作图进度/空画布，下窗显示解题进度；布局不跳 |
| `result` | 上下双窗 | 上窗图形，下窗答案 + 解析；默认 50/50 |
| `error` | 上下双窗 | 上窗保留上一次图形/空态，下窗错误卡 + 重试 |

设置、历史、日志、导出预览仍然是全屏页，盖住整个应用；它们不是“解析”的一部分。

### 3.2 分隔条

- 位置：`#main` 内，上窗和下窗之间。
- 高度：24px（视觉握把 44×4px，居中）。
- 拖动：只拖这条 24px，不在内容区抢手势。
- 默认：50/50。
- 范围：动态，保证上窗 ≥ 200px、下窗 ≥ 200px；在 390×844 上大约是 30/70–70/30。
- 磁吸：松手时距离 50% 小于 5% 就回到 50/50；其余位置保留用户拖到的比例。
- 双击：回 50/50。
- 键盘：`role="separator"`，`aria-orientation="horizontal"`，`aria-valuenow`；方向键 ±2%，Home/End 到最小/最大，Enter 回 50/50。
- 持久化：`localStorage["hj_split_v1"] = { ratio: 0.5 }`；只存比例，不存像素。
- 拖动时右侧浮出一个小胶囊：`图形 50% · 解析 50%`，松手 600ms 后淡出。

### 3.3 手势分区

| 区域 | 单指 | 双指 | 纵向滚动 |
|---|---|---|---|
| 上窗画布 | 拖点/线（JSXGraph 原有） | 缩放/平移 | 不滚动 |
| 分隔条 | 拖比例 | — | — |
| 下窗内容 | 滚动解析 / 点按钮 | — | 只滚下窗 |
| 下窗横向 | 切换小题（保留现有 tabs/横滑） | — | 不影响上窗 |

明确禁止：

- 下窗滚到顶继续下拉 **不** 展开/收起任何东西；下窗就是下窗。
- 上窗拖动 **不** 改变分隔条比例。
- 下窗滚动 **不** 触发 `_fitVisible2D()`。
- 分隔条拖动 **不** 触发画布 resize（松手后才 resize）。

### 3.4 键盘

- 键盘弹起时，用现有 `--m-kb` / `visualViewport` 计算可用高度。
- 下窗底边抬到键盘上方；下窗高度缩小，内容滚动到输入框。
- 如果可用高度不足以同时保留两窗：
  - 上窗临时收成 **44px 图形条**（只留一条“图形已收起，点按展开”的条，不盖住下窗）；
  - 下窗占剩余高度；
  - 键盘关闭后恢复用户原来的比例。
- 不把输入框做成覆盖全屏的弹层；追问/微调仍然发生在下窗里。

### 3.5 旋转 / 折叠屏

- 监听 `resize` + `orientationchange`（240ms 防抖）。
- 用比例重算像素，不保留旧像素高度。
- 重新夹紧到上下限；如果旧比例在横屏合法、竖屏不合法，夹到最近边界。
- 旋转后松手位置不跳：先写新高度，再统一 `resize + fit`。

---

## 4. 版式

### 4.1 390×844 的计算

```
安全区 top 0
topbar                52
main                  762   (844 - 52 - 30)
分隔条                 24
上窗 50%              369
下窗 50%              369
statusbar             30
```

- 上窗：画布 369px（`stageTop` 工具浮在顶部 8px）。
- 下窗：header 40px + `.anbody` 329px。
- 下窗首屏大约能放：原题卡 36px（收起）+ 答案卡 110px + 解析标题/前两段。
- 拖到 30/70：上窗 222px、下窗 518px；适合长解析。
- 拖到 70/30：上窗 518px、下窗 222px；适合看复杂立体图。
- 360×640 小屏：main 558px；50/50 时上下各 267px，仍可用；上限会自动夹到约 63/37，保证下窗 ≥ 200px。

### 4.2 线框

```
┌──────────────────────────────────┐
│ topbar 52                        │
├──────────────────────────────────┤
│ [ (1) (2) ]          [工具条]     │
│                                  │
│            上窗：图形             │
│         （独立拖动/缩放）          │
│                                  │
├───────────━━━━━━━━───────────────┤  ← 24px 分隔条
│ ◀ ▶  步骤 3/6   ▶播放   ⋯        │  ← 40px header
│ ┌ 原题（收起） ────────────────┐ │
│ │ 答案                        │ │
│ │ 解析（独立滚动）             │ │
│ │ ...                         │ │
│ └─────────────────────────────┘ │
├──────────────────────────────────┤
│ statusbar 30                     │
└──────────────────────────────────┘
```

### 4.3 视觉规范

| 元素 | 规格 |
|---|---|
| 上窗背景 | `var(--bg)` / 画布原背景 |
| 下窗背景 | `var(--panel)` |
| 分隔条 | 24px 高，`var(--panel)`，上下各 1px `var(--line)` |
| 握把 | 44×4px，圆角 2px，`var(--line)`；拖动时 `var(--accent)`，长度 56px |
| 下窗 header | 40px，底部 1px `var(--line)`，实色，不用毛玻璃 |
| 圆角 | 上下窗之间不做大圆角；这是分屏，不是卡片浮层 |
| 阴影 | 分隔条下方 `0 1px 0 rgba(20,24,32,.04)`；不加大投影 |
| 页边距 | 沿用 `--m-gutter: 14px`、`--m-card-pad: 12px` |
| 解析字号 | 15.5px / 1.9（沿用手机端） |
| KaTeX | 0.96–1em；不因分屏缩小 |

下窗不再显示“解答”大标题；header 直接用步骤条。没有步骤时显示“解析”两个字 + 答案跳转。

### 4.4 下窗内容顺序

沿用现有顺序，不新增层级：

1. `#mQCard` 原题卡（默认收起，36–40px）
2. `#ansCard` 答案卡（小题 tabs、定位答案、追问、微调入口）
3. `#anaCard` 解析卡
4. `#chatCard` 追问（有对话时）
5. `#refine` 微调卡（点“微调”才显示）

这样用户从下窗顶部往下读，和现在一致；区别只是它不会再盖住上图。

---

## 5. 技术方案

### 5.1 不搬 DOM，只改定位

不改 `solver.js`，不把 `#stage` / `#rightPanel` 搬进新容器。移动端 CSS 直接覆盖：

```css
@media (max-width: 760px) {
  body.m-split #stage {
    position: absolute;
    left: 0; right: 0; top: 0;
    height: var(--m-top-h);
    overflow: hidden;
  }

  body.m-split #rightPanel,
  body.m-split #rightPanel.collapsed {
    position: absolute;
    left: 0; right: 0;
    top: calc(var(--m-top-h) + var(--m-split-h));
    bottom: 0;
    height: auto;
    transform: none;
    border-radius: 0;
    border-top: none;
    box-shadow: none;
  }

  body.m-split #mSplit {
    position: absolute;
    left: 0; right: 0;
    top: var(--m-top-h);
    height: var(--m-split-h);
    z-index: 8;
  }
}
```

`#mSplit` 由 `mobile-sheet.js` 在移动端创建，桌面不渲染。

### 5.2 关键：拖动时冻结画布，松手再 fit

如果拖动时直接改 `#stage` 高度，JSXGraph 的 canvas 可能被 CSS 拉伸，看起来图会变形；如果每帧 `board.resize()`，又会卡。

做法：

1. 按下分隔条时，记下当前画布实际像素高度 `canvasH`。
2. 拖动过程中：
   - `#stage` 高度跟着 `--m-top-h` 走；
   - `#canvasHost` / `#g3d` 临时 `height: canvasH px`，外层 `#stage` `overflow: hidden`；
   - 画布位图不变，只被裁切；
   - 不调用 `board.resize()`、不派发 `resize`。
3. 松手后：
   - 清掉临时高度；
   - 派发一次 `resize`；
   - 120ms 后调用 `HJ._fitVisible2D()`（2D）/ `render3d` 的 resize（3D）；
   - 如果是 3D，拖动期间继续用 `m-split-dragging` 暂停渲染。

这样拖动是纯布局 + 裁切，不碰画布内部坐标系；松手才付一次重排成本。

### 5.3 布局状态

```js
var Split = {
  ratio: 0.5,          // 上窗占比
  minPane: 200,        // 上下各自最小高度
  divider: 24,
  kb: 0,
  savedRatio: 0.5
};
```

`apply()`：

```js
var mainH = main.clientHeight;
var usable = mainH - Split.divider;
var topMin = Math.max(Split.minPane, usable * 0.28);
var topMax = Math.min(usable - Split.minPane, usable * 0.72);
var top = clamp(usable * Split.ratio, topMin, topMax);
root.style.setProperty("--m-top-h", top + "px");
```

注意：`topMin` / `topMax` 用 `usable` 反算，保证小屏也不会把某一窗压死。

### 5.4 要改的函数

在 `solver/mobile-sheet.js` 内做布局适配，不新写第二套外壳。所有 `buildHome` / `buildObjects` / `arrangeAnswerP0` / `moveStepbar` 原样复用。

| 函数 | 改动 |
|---|---|
| `measure()` | split 模式下算 `mainH`、`usable`、上下限，不再算 `maxOffset` |
| `paintSheet()` | split 模式写 `--m-top-h`，不写 `transform` / 圆角 |
| `setDetent(i)` | 映射：0 = 下窗 70%（看解析），1 = 50/50，2 = 上窗 70%（看图） |
| `snap()` | split 模式只做 50% 磁吸，不做三档吸附 |
| `settleStage()` | split 模式在松手后统一 resize + fit；不再设 `--m-stage-bottom` |
| `bindHandleDrag()` | split 模式只绑 `#mSplit`，不绑 `.ph` / 内容区 |
| `bindContentDrag()` | split 模式直接 return，下窗只滚动 |
| `syncFlags()` | split 模式不设 `m-peek` / `m-sheet-high` / `m-sheet-full` |
| `applyPadding()` | split 模式固定 12px，不再加 `offset` |
| `layout()` | split 模式重算比例 + 夹紧，不调用 `paintSheet` 的浮层逻辑 |
| `buildObjects()` / `openObjects()` | 对象页继续在 `#rightPanel` 内绝对定位，自然只盖下窗；隐藏它自己的拉杆 |
| `closeObjects()` | 恢复打开前的比例，不固定回 50/50 |
| `off()` | 清理 `#mSplit`、`body.m-split`、内联变量 |

`layers.js` 的返回逻辑要加一条：`HJSheetDebug.mode === "split"` 时不做“先收浮层再返回”，直接走返回/首页。

### 5.5 兼容 API

`HJSheetDebug` 保留，避免 `layers.js` / `mobile-ui.js` 报错：

```js
HJSheetDebug = {
  mode: "split",
  set: function (i) { /* 0/1/2 映射到比例 */ },
  offset: function () { return 0; },
  detents: function () { return [0, 0, 0]; },
  home: function (on) { /* 同现有 */ },
  off: function () { /* 还原 */ }
};
```

`mobile-ui.js` 的 `openRefineCard()` 里 `HJSheetDebug.set(0)` 会变成“下窗放到 70%”，正好给微调更多空间。

### 5.6 对象页 / 微调面板

- `#mObjPage` 当前就是 `position:absolute; inset:0` 在 `#rightPanel` 内，天然只覆盖下窗；保留。
- 对象页自己的 20px 拉杆在 split 模式下隐藏（避免和分隔条混淆），用页面里的返回按钮回解析。
- `.m-refine-sheet` 现在是 `position:fixed` 全屏 + scrim；split 模式下改成 `position:absolute` 相对 `#rightPanel`，scrim 只盖下窗。这样微调时上图仍然可看、可拖，参数改动可以即时看效果。
- 其他全屏页（设置 / 历史 / 日志 / 向导）不变，仍然全屏。

### 5.7 键盘

现有 `layers.js` 只写 `--m-kb`；split 模式在 `#main` 上再减一次：

```css
body.m-split #main {
  bottom: calc(var(--m-sb) + var(--m-safe-bottom) + max(var(--m-kb, 0px), env(keyboard-inset-height, 0px)));
}
```

然后 `layout()` 重算 `usable`。当 `usable < 380px`：

- 上窗固定 44px；
- 下窗填满剩余；
- `body.m-kb-open` 下隐藏上窗画布，只留一条“图形”条；
- 键盘关闭后恢复 `Split.ratio`。

输入框避让沿用现有 `nudgeInputIntoView`，只是在新的容器高度下重算。

---

## 6. 状态与事件

### 6.1 body class

| class | 含义 |
|---|---|
| `m-split` | 移动端双窗布局生效 |
| `m-split-dragging` | 正在拖分隔条；暂停 3D、停过渡 |
| `m-kb-open` | 键盘弹起（已有） |
| `m-home` | 首页（已有） |
| `m-has-result` | 有结果（已有） |
| `m-solving` | 解题中（已有） |

不再使用：`m-peek`、`m-sheet-high`、`m-sheet-full`（split 模式下）。

### 6.2 事件

- `hj-split-change`：比例变化（拖动结束/键盘恢复），detail `{ratio}`；对象页/调试用。
- `hj-layout-change`：布局模式变化（home/split/result），给埋点/测试用。
- 现有 `resize`：只在松手、旋转、键盘稳定后派发一次，避免死循环。

### 6.3 持久化

```js
localStorage["hj_split_v1"] = JSON.stringify({ ratio: 0.5, ts: Date.now() });
```

- 启动读取；非法值回 0.5。
- 不写进解题记录，不参与导出。
- 清除缓存/换设备回到 50/50。

---

## 7. 与现有功能的兼容

| 功能 | 兼容方式 |
|---|---|
| 小题 tabs | 保留在答案卡/画布顶部；切换只换内容，不改比例 |
| 步骤条 | 留在下窗 header；上一步/下一步只更新图和解析，不滚动下窗 |
| 播放 | 同上；播放时下窗可继续滚动 |
| 定位答案 | 仍然聚焦画布答案对象；上窗不位移 |
| 对象页 | 只盖下窗；上图保持可见，参数改动实时看 |
| 微调 | 下窗内卡片或下窗内 sheet；不盖上图 |
| 追问 | 下窗内卡片；键盘弹起时下窗让位 |
| 导出 | 不受影响；导出页仍是独立页面 |
| 3D | 上窗旋转/缩放；拖动分隔条时暂停渲染，松手 resize |
| 皮肤 | 分隔条/下窗用现有 CSS 变量，不新增硬编码颜色 |
| 桌面 | 所有改动在 `max-width:760px` + `MQ` 内；桌面三栏不动 |

---

## 8. 实施顺序

### P0 布局骨架（0.5–1 天）

- 加 `#mSplit`、`body.m-split` CSS；
- 固定 50/50，不可拖；
- 上窗 `#stage`、下窗 `#rightPanel` 重新定位；
- 禁用浮层 transform / 内容拖拽 / `m-peek`；
- 验证：首页、解题、结果、对象页、追问、微调、导出都不炸。

### P1 分隔条（1–1.5 天）

- pointer 拖拽 + 50% 磁吸 + 双击复位 + 键盘操作；
- 拖动时冻结画布，松手 resize + fit；
- 比例持久化；
- 验证：连续拖 100 次无错位、无 console error；2D/3D 都不变形。

### P2 键盘与对象页（0.5–1 天）

- 键盘 inset 下重算；可用高度不足时上窗收 44px；
- 对象页/微调 sheet 限制在下窗；
- 恢复打开前比例；
- 验证：真机输入不遮挡、上图仍可见。

### P3 细节（1 天）

- 比例胶囊、拖动反馈、下窗 header 紧凑化；
- 答案跳转/回到顶部（可选）；
- 小屏 360×640、横屏、平板宽度；
- 截图回归。

### P4 兼容与收尾（1 天）

- `HJSheetDebug` 映射、`layers.js` 返回逻辑；
- 旧 B′ fallback 开关（`?ml=sheet` / `localStorage`）；
- `tools/verify.js` / UI harness；
- 真机验收。

**合计：3–5 天**（不含真机等待）。

---

## 9. 验收标准

### 9.1 布局

- 390×844：上窗 369px、下窗 369px、分隔条 24px，误差 ≤ 1px。
- 360×640：上下都不小于 200px；无重叠、无空隙。
- 768×1024 / 横屏：比例夹紧后仍完整；不出现横向滚动条。
- 上下窗之间只有 1 条分隔线，不出现双层阴影/双层圆角。

### 9.2 独立交互

- 在下窗滚动 500px，上窗图形包围盒不变。
- 在上窗拖动一个点 20 次，下窗 `scrollTop` 不变、分隔条比例不变。
- 拖动分隔条 100 次，松手后无重叠/空隙；画布不变形；控制台无异常。
- 下窗滚到顶部继续下拉，不触发任何浮层展开/收起。
- 下窗横向切小题，上窗图形切换，但比例不变。

### 9.3 键盘

- 点追问/微调输入框，键盘弹起后输入框可见，不被键盘遮住。
- 键盘弹起时上窗至少保留 44px 或完整可见（按可用高度）。
- 键盘关闭后比例恢复；不残留 `--m-kb` 造成的空白。

### 9.4 功能回归

- 首页 → 解题 → 结果 → 微调 → 追问 → 对象页 → 导出，全链路可走。
- 历史记录打开、横竖屏切换、返回首页再进来，比例保持。
- 3D 题：旋转、缩放、分隔条拖动、对象页均正常。
- 导出 HTML 与在线版一致；桌面端无变化。

### 9.5 性能

- 拖动分隔条 60fps（中端 Android）；不出现整页重排闪烁。
- 松手后 200ms 内完成 fit；不连续派发 resize。
- 下窗长解析（5000 字 + 20 个公式）滚动无明显掉帧。

---

## 10. 风险与对策

| 风险 | 对策 |
|---|---|
| 拖动时画布被 CSS 拉伸 | 拖动期间冻结 `#canvasHost/#g3d` 像素高度，只裁切；松手再 resize |
| 每帧 resize 导致卡顿/死循环 | 拖动期间不派发 resize；松手 60ms 后只派发一次，fit 再延 120ms |
| `m-peek` / `m-sheet-*` 旧逻辑残留 | split 模式不设这些 class；CSS 用 `body.m-split` 显式覆盖 |
| `HJSheetDebug` 被其他模块调用 | 保留 API，做 0/1/2 → 比例映射；`layers.js` 加 mode 判断 |
| 对象页/微调 sheet 仍全屏 | split 模式下改 `position:absolute` 相对下窗；scrim 只盖下窗 |
| 小屏下窗太矮 | 动态上下限，保证每窗 ≥ 200px；键盘时上窗收 44px |
| 旧记录/旧页面缓存 | 资源加版本戳；fallback 开关可切回 B′ |
| 3D 暂停条件失效 | 复用 `m-sheet-dragging` 或新增 `m-split-dragging`，同步 `render3d.js` 判断 |

---

## 11. 不做什么

- 不做“上窗固定 30%、下窗全屏”的伪分屏；那还是浮层。
- 不做下窗盖住上窗的“专注模式”；要看大图就把分隔条往下拖。
- 不在分屏里再加一条题目输入框；收题仍然在首页。
- 不把题干条硬塞进上窗；原题继续用下窗顶部的 `#mQCard` 折叠卡，避免再切一条 44px 挤压画布。
- 不改桌面三栏，不改 `solver.js` 的解题/渲染链路。

---

## 12. 建议的默认值

| 项 | 默认 |
|---|---|
| 初始比例 | 50 / 50 |
| 可拖范围 | 约 30/70–70/30，动态保证每窗 ≥ 200px |
| 磁吸 | 50% ±5% |
| 双击 | 回 50/50 |
| 分隔条 | 24px，握把 44×4px |
| 下窗 header | 40px |
| 键盘时上窗 | 最少 44px 图形条 |
| 持久化 | `hj_split_v1`，只存比例 |
| fallback | `?ml=sheet` 或 `localStorage["hj_m_layout"]="sheet"` |

这套默认值的核心判断：**默认给图和解析各一半；用户拖一次就记住；永远不互相盖住。**
