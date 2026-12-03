# -*- coding: utf-8 -*-
"""
协议正文数据转换：agreement-data.json → agreement-data.js
=========================================================

背景：
    老工程 `utils/agreement-content.js` 用 `import data from './agreement-data.json'` 引正文。
    uni-app x 不保证支持 JSON 模块导入，因此在迁移工程里生成等价的 JS 模块。

为什么保留 JSON 作为唯一来源：
    `scripts/build_agreement_site.py`（老工程）从同一份 JSON 生成线上静态页，
    App 内置正文与域名 HTML 靠同源保证一致，这条链路不能断。

用法：
    python scripts/gen-agreement-data.py

产物：
    utils/agreement-data.js   （export default 一个对象字面量）

何时重跑：
    协议正文有任何修改后。跑完记得同时执行老工程的 build_agreement_site.py 重新生成线上页。
"""

import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
DST_ROOT = os.path.abspath(os.path.join(HERE, ".."))
SRC_JSON = os.path.abspath(os.path.join(DST_ROOT, "..", "campus-safety-app-master", "utils", "agreement-data.json"))
DST_JS = os.path.join(DST_ROOT, "utils", "agreement-data.js")

HEADER = """/**
 * 协议正文数据（由 agreement-data.json 转换而来，勿手改）
 *
 * 为什么不用 .json：
 *   老工程用 `import data from './agreement-data.json'`，uni-app x 不保证支持 JSON 模块导入，
 *   这里改为等价的 JS 模块（export default 一个对象字面量），语义完全一致。
 *   正文修改仍以 JSON 为唯一来源，改完重跑 scripts/gen-agreement-data.py。
 */
"""


def main():
    if not os.path.isfile(SRC_JSON):
        raise SystemExit("找不到源文件：%s" % SRC_JSON)
    with open(SRC_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)
    body = json.dumps(data, ensure_ascii=False, indent=2)
    out = HEADER + "const AGREEMENT_DATA = " + body + "\n\nexport default AGREEMENT_DATA\n"
    os.makedirs(os.path.dirname(DST_JS), exist_ok=True)
    with open(DST_JS, "w", encoding="utf-8") as f:
        f.write(out)
    print("已生成 %s（%d 行，%d 个顶层键）" % (
        os.path.relpath(DST_JS, DST_ROOT), out.count("\n"), len(data)))


if __name__ == "__main__":
    main()
