---
title: mdread 功能演示
author: mdread
date: 2025-01-01
tags: markdown, reader, demo
---

# mdread 功能演示 📖

这是一个用来验证渲染效果与排版细节的示例文档。把 `mdread.py` 指向任意目录，就能在浏览器里舒服地读 Markdown。

## 一、文本与内联样式

普通段落文字，包含 **粗体**、*斜体*、~~删除线~~、`行内代码`、[外部链接](https://commonmark.org) 与自动链接 <https://spec.commonmark.org>。
行内公式支持 $E = mc^2$ 与 $a^2 + b^2 = c^2$ 这样的写法。

> 引用块：好的排版让长文阅读不再疲惫。
>
> —— 第二段引用，同样支持 **粗体** 与 `代码`。

> [!NOTE]
> GitHub 风格的提示框：说明类信息。

> [!TIP]
> 提示类信息，用来给读者一个小技巧。

> [!WARNING]
> 警告类信息，注意风险。

> [!CAUTION]
> 危险操作提醒。

## 二、列表与任务

- 无序列表项
  - 嵌套子项
  - 嵌套子项二
- 另一项，带中文标点：注意、逗号，句号。

1. 有序列表
2. 第二项
   1. 嵌套有序
3. 第三项

- [x] 已完成的待办事项
- [ ] 未完成的待办事项
- [ ] 支持嵌套
  - [ ] 子任务

## 三、代码

行内高亮：`const answer = 42`。

```javascript
// 代码块带行号、语言标签与一键复制
function fib(n, memo = new Map()) {
  if (n <= 1) return n;
  if (memo.has(n)) return memo.get(n);
  const value = fib(n - 1, memo) + fib(n - 2, memo);
  memo.set(n, value);
  return value;
}

console.log(fib(30));
```

```python
from dataclasses import dataclass

@dataclass
class Doc:
    path: str
    words: int

    @property
    def reading_minutes(self) -> float:
        return self.words / 400
```

无语言标注的代码块：

```
plain text block
  保留    空格与缩进
```

## 四、表格

| 功能 | 是否支持 | 说明 |
| --- | :---: | --- |
| 代码高亮 | ✅ | highlight.js，自动识别语言 |
| 数学公式 | ✅ | KaTeX，支持行内与块级 |
| 流程图 | ✅ | mermaid，首次使用时懒加载 |
| 热重载 | ✅ | 文件被外部修改时自动重渲染 |
| 中文排版 | ✅ | 字号/行宽/字体可调 |

## 五、数学公式

块级公式：

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

矩阵：

$$
\begin{pmatrix} a & b \\ c & d \end{pmatrix}
\begin{pmatrix} x \\ y \end{pmatrix}
=
\begin{pmatrix} ax + by \\ cx + dy \end{pmatrix}
$$

## 六、流程图（mermaid）

```mermaid
flowchart LR
  A[Markdown 文件] --> B{解析}
  B -->|marked| C[HTML]
  C --> D[高亮 / 公式 / 图表]
  D --> E[舒适阅读]
```

```mermaid
sequenceDiagram
  participant U as 用户
  participant S as mdread 服务
  U->>S: 打开文件
  S-->>U: 返回 Markdown
  U->>S: 轮询 mtime
  S-->>U: 文件已变更
```

## 七、相对链接

- 同级文档：[附录笔记](notes.md)
- 深层文档：[第三层文档](sub/third.md)
- 站内锚点：[跳到表格](#四表格)
- 相对图片：![示例图片](img/dot.png)

## 八、脚注与其它

这里有脚注引用[^1]，还有第二个[^note]。

<details>
<summary>点击展开：折叠内容</summary>

折叠块内部也可以放列表、代码等：

- 第一项
- 第二项

</details>

---

### 三级标题示例

#### 四级标题示例

##### 五级标题示例

###### 六级标题示例

[^1]: 这是第一条脚注，阅读器会把它渲染成文末注释并生成双向链接。
[^note]: 支持多个脚注，编号按引用顺序生成。
