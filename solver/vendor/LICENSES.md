# 第三方组件许可

本项目 `solver/vendor/` 与 `solver/vendor3d/` 下的第三方代码及其许可如下。

| 组件 | 版本 | 许可 | 文件 | 许可全文 |
|---|---|---|---|---|
| JSXGraph | 1.12.2 | LGPL-3.0 **或** MIT（本项目按 MIT 使用） | `vendor/jsxgraph.js`、`vendor/jsxgraph.css` | https://github.com/jsxgraph/jsxgraph/blob/master/LICENSE.MIT |
| KaTeX | 0.19.0 | MIT | `vendor/katex/*` | https://github.com/KaTeX/KaTeX/blob/main/LICENSE |
| three.js | r127 | MIT | `vendor3d/three.min.js` | https://github.com/mrdoob/three.js/blob/r127/LICENSE |
| OrbitControls | r127 | MIT | `vendor3d/OrbitControls.js` | 同上 |
| Lucide Icons | 1.59.0 | ISC | `vendor/icons.js`（sprite 出处已在文件头注明） | https://github.com/lucide-icons/lucide/blob/main/LICENSE |
| Noto Serif SC（子集） | 400/700 WOFF2 | SIL OFL 1.1 | `fonts/NotoSerifSC-400.woff2`、`fonts/NotoSerifSC-700.woff2` | `fonts/OFL-NotoSerifSC.txt` |

## 说明

- **JSXGraph** 采用双许可（LGPL-3.0 / MIT）。本项目选择 **MIT** 分支使用，
  因此需在分发时保留其版权声明——`vendor/jsxgraph.js` 文件头的版权块已完整保留，不得删除或改写。
- `vendor/jsxgraph.js` 为 **官方 npm 原版**（`jsxgraph@1.12.2/distrib/jsxgraphcore.min.js`），
  未做任何修改。如需升级，请从官方渠道获取，不要在本地改写后分发。
- KaTeX、three.js、OrbitControls、Lucide、Noto Serif SC 的版权信息分别保留在各自源文件或同目录许可文本中。

## 自研部分

`solver/solver.js`、`solver/ui.js`、`solver/serve.js`、`solver/mock.js`、
`solver/geometry.js`、`solver/shim.js`、`solver/vendor3d/render3d.js`、`solver/ui.css`
均为本项目自行编写，不含上述第三方代码。
