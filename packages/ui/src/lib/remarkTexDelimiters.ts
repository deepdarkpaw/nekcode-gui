import type {} from "micromark-extension-math";
import type { Code, Construct, State, Token } from "micromark-util-types";
import type {} from "remark-parse";
import type { Plugin } from "unified";

const slash = 92;
const lineEnding = (code: Code) => code !== null && code < -2;

/** Emit remark-math's native tokens for both inline and display TeX delimiters. */
function texDelimiters(display: boolean): Construct {
  const node = display ? "mathFlow" : "mathText";
  const delimiter = display ? "mathFlowFence" : "mathTextSequence";
  const value = display ? "mathFlowValue" : "mathTextData";
  const opening = display ? 91 : 40; // [ or (
  const closing = display ? 93 : 41; // ] or )

  return {
    concrete: display,
    tokenize(effects, ok, nok) {
      let escape: Token;
      const start: State = (code) => {
        effects.enter(node);
        effects.enter(delimiter);
        effects.consume(code);
        return open;
      };
      const open: State = (code) => {
        if (code !== opening) return nok(code);
        effects.consume(code);
        effects.exit(delimiter);
        // A flow opener can interrupt prose on the previous line without a blank line.
        return display && this.interrupt ? ok : content;
      };
      const content: State = (code) => {
        if (code === null) return nok(code);
        if (lineEnding(code)) {
          if (!display) return nok(code);
          effects.enter("lineEnding");
          effects.consume(code);
          effects.exit("lineEnding");
          return nextLine;
        }
        if (code === slash) {
          escape = effects.enter(value);
          effects.consume(code);
          return escaped;
        }
        effects.enter(value);
        return data(code);
      };
      const nextLine: State = (code) =>
        this.parser.lazy[this.now().line] ? nok(code) : content(code);
      const data: State = (code) => {
        if (code === slash || code === null || lineEnding(code)) {
          effects.exit(value);
          return content(code);
        }
        effects.consume(code);
        return data;
      };
      const escaped: State = (code) => {
        if (code === opening || code === null || lineEnding(code)) return nok(code);
        if (code === closing) {
          escape.type = delimiter;
          effects.consume(code);
          effects.exit(delimiter);
          effects.exit(node);
          return display ? endOfBlock : ok;
        }
        effects.consume(code); // A doubled backslash is literal TeX data, not a closing delimiter.
        effects.exit(value);
        return content;
      };
      const endOfBlock: State = (code) => {
        if (code === null || lineEnding(code)) return ok(code);
        if (code !== 32 && code !== -2 && code !== -1) return nok(code);
        effects.enter("lineSuffix");
        effects.consume(code);
        effects.exit("lineSuffix");
        return endOfBlock;
      };
      return start;
    },
  };
}

/** Register bracket math at block boundaries and parenthesis math in Markdown text only. */
export const remarkTexDelimiters: Plugin = function () {
  const data = this.data();
  (data.micromarkExtensions ??= []).push({
    flow: { [slash]: texDelimiters(true) },
    text: { [slash]: texDelimiters(false) },
  });
};
