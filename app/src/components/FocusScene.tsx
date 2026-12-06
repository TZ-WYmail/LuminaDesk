const CODE_LINES = [
  [
    ["const", "kw"],
    [" focus", "fn"],
    [" = ", "op"],
    ["await", "kw"],
    [" desk.", "plain"],
    ["begin", "fn"],
    ["({", "punct"],
  ],
  [
    ["  scene", "prop"],
    [": ", "punct"],
    ["'writing'", "str"],
    [",", "punct"],
  ],
  [
    ["  duration", "prop"],
    [": ", "punct"],
    ["25", "num"],
    [",", "punct"],
  ],
  [
    ["  protect", "prop"],
    [": ", "punct"],
    ["{", "punct"],
    [" posture", "prop"],
    [": ", "punct"],
    ["true", "kw"],
    [" }", "punct"],
    [",", "punct"],
  ],
  [["});", "punct"]],
  [["", "plain"]],
  [["// 第 3 章：潮汐之间", "comment"]],
  [["The sea remembered every word", "plain"]],
  [["we never said out loud.", "plain"]],
  [["", "plain"]],
  [["if", "kw"], [" (", "punct"], ["silence", "plain"], [") ", "punct"], ["{", "punct"]],
  [["  return", "kw"], [" ", "plain"], ["light", "fn"], ["(", "punct"], ["memory", "plain"], [");", "punct"]],
  [["}", "punct"]],
];

export function FocusScene() {
  return (
    <div className="focus-scene" aria-hidden="true">
      <div className="scene-wash" />
      <div className="mock-window code-window">
        <div className="mock-chrome">
          <span className="traffic">
            <i />
            <i />
            <i />
          </span>
          <span className="mock-tab is-active">chapter-03.md</span>
          <span className="mock-tab">outline.ts</span>
          <span className="mock-chrome__right">⌘ K</span>
        </div>
        <div className="code-gutter">
          {CODE_LINES.map((_, index) => (
            <span key={index}>{index + 1}</span>
          ))}
        </div>
        <pre className="code-body">
          {CODE_LINES.map((line, index) => (
            <div className="code-line" key={index}>
              {line.map(([text, kind], part) =>
                text ? (
                  <span className={`tok-${kind}`} key={part}>
                    {text}
                  </span>
                ) : (
                  <span key={part}> </span>
                ),
              )}
            </div>
          ))}
        </pre>
        <div className="code-status">
          <span>main</span>
          <span>Ln 12, Col 18</span>
          <span>UTF-8</span>
        </div>
      </div>

      <div className="mock-window doc-window">
        <div className="mock-chrome mock-chrome--doc">
          <span className="traffic">
            <i />
            <i />
            <i />
          </span>
          <span className="doc-title">第三章 · 潮汐之间</span>
          <span className="mock-chrome__right">1,842 字</span>
        </div>
        <div className="doc-body">
          <span className="doc-kicker">DRAFT · 03</span>
          <h3>海面把光揉碎，又慢慢拼好。</h3>
          <p>
            她坐在防波堤的尽头，风从很远的地方赶来，带着盐和旧信纸的味道。
            潮水一寸寸退下去，露出礁石上细密的纹路，像某种尚未破译的笔记。
          </p>
          <p>
            “如果专注也有形状，”她想，“大概就是此刻——世界退到很远，
            只剩下呼吸、键盘，和一行还没写完的句子。”
          </p>
          <div className="doc-caret">
            <i />
          </div>
        </div>
        <div className="doc-foot">
          <span>自动保存于 21:24</span>
          <span>专注模式</span>
        </div>
      </div>

      <div className="scene-note-card">
        <span className="scene-note-card__pin" />
        <small>TODAY&apos;S ONE THING</small>
        <p>写完第三章的前 1,200 字</p>
        <span>不打开消息 · 不查数据</span>
      </div>
    </div>
  );
}
