# 附录笔记

这个文件用来验证**相对路径**与**站内锚点**：

- 返回演示文档：[demo.md](demo.md)
- 跳转到演示文档的某一节：[看表格那一节](demo.md#四表格)
- 子目录里的文件：[再深一层](sub/third.md)

## 相对图片

![测试图片](img/dot.png)

## 代码与引用在同一文件里

> 引用里的 `行内代码` 与 [链接](demo.md) 都应正常。

```bash
mdread() { python3 mdread.py "$@" --no-open; }
```
