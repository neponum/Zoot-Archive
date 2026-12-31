import { StoryLine } from '../../types';
import { normalizeInlineTags } from '../../lib/textUtils';
import { resolveStoryValue, resolveStoryVariablesInText } from './storyVariablesService';

export enum TokenType {
  LEFT_BRACKET,
  RIGHT_BRACKET,
  LEFT_PAREN,
  RIGHT_PAREN,
  EQUALS,
  COMMA,
  IDENTIFIER,
  STRING,
  TEXT,
  NEWLINE,
  EOF
}

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  col: number;
}

export class Lexer {
  public input: string;
  public pos: number = 0;
  private line: number = 1;
  private col: number = 1;
  private insideTag: boolean = false;

  constructor(input: string) {
    this.input = input;
  }

  nextToken(): Token {
    if (this.pos >= this.input.length) {
      return { type: TokenType.EOF, value: '', line: this.line, col: this.col };
    }

    const char = this.input[this.pos];

    if (!this.insideTag) {
      if (char === '[') {
        this.insideTag = true;
        return this.emitToken(TokenType.LEFT_BRACKET, '[');
      }
      if (char === '\n') {
        const token = this.emitToken(TokenType.NEWLINE, '\n');
        this.line++;
        this.col = 1;
        return token;
      }
      // Collect text
      let text = '';
      while (this.pos < this.input.length && this.input[this.pos] !== '[' && this.input[this.pos] !== '\n') {
        text += this.input[this.pos];
        this.pos++;
        this.col++;
      }
      return { type: TokenType.TEXT, value: text, line: this.line, col: this.col - text.length };
    } else {
      // Inside tag
      while (this.pos < this.input.length && /\s/.test(this.input[this.pos]) && this.input[this.pos] !== '\n') {
        this.pos++;
        this.col++;
      }

      if (this.pos >= this.input.length) return this.nextToken();

      const c = this.input[this.pos];
      if (c === ']') {
        this.insideTag = false;
        return this.emitToken(TokenType.RIGHT_BRACKET, ']');
      }
      if (c === '(') return this.emitToken(TokenType.LEFT_PAREN, '(');
      if (c === ')') return this.emitToken(TokenType.RIGHT_PAREN, ')');
      if (c === '=') return this.emitToken(TokenType.EQUALS, '=');
      if (c === ',') return this.emitToken(TokenType.COMMA, ',');
      if (c === '"') {
        const startCol = this.col;
        this.pos++; // skip opening quote
        this.col++;
        let str = '';
        while (this.pos < this.input.length && this.input[this.pos] !== '"') {
          str += this.input[this.pos];
          this.pos++;
          this.col++;
        }
        if (this.pos < this.input.length) {
          this.pos++; // skip closing quote
          this.col++;
        }
        return { type: TokenType.STRING, value: str, line: this.line, col: startCol };
      }
      if (c === '\n') {
        this.insideTag = false;
        return this.nextToken();
      }

      // Identifier or unquoted value
      const startCol = this.col;
      let id = '';
      while (this.pos < this.input.length && /[^\s\[\]\(\)=,]/.test(this.input[this.pos])) {
        id += this.input[this.pos];
        this.pos++;
        this.col++;
      }
      // Safety: guarantee forward progress on unexpected characters inside a tag (e.g. '[' in "[[Sticker(...)]]").
      // Without this the lexer would return an empty token forever and hang the parser.
      if (id === '' && this.pos < this.input.length) {
        id = this.input[this.pos];
        this.pos++;
        this.col++;
      }
      return { type: TokenType.IDENTIFIER, value: id, line: this.line, col: startCol };
    }
  }

  private emitToken(type: TokenType, value: string): Token {
    const token = { type, value, line: this.line, col: this.col };
    this.pos += value.length;
    this.col += value.length;
    return token;
  }
}

export class StoryParser {
  private lexer: Lexer;
  private currentToken: Token;
  private currentCharacterName: string | undefined;

  constructor(script: string) {
    this.lexer = new Lexer(script);
    this.currentToken = this.lexer.nextToken();
  }

  private eat(type: TokenType): Token {
    if (this.currentToken.type === type) {
      const token = this.currentToken;
      this.currentToken = this.lexer.nextToken();
      return token;
    }
    // Graceful recovery: just skip and move on if unexpected
    const token = this.currentToken;
    this.currentToken = this.lexer.nextToken();
    return token;
  }

  private isType(type: TokenType): boolean {
    return this.currentToken.type === type;
  }

  parse(): StoryLine[] {
    const lines: StoryLine[] = [];
    while (this.currentToken.type !== TokenType.EOF) {
      const lineObjects = this.parseLine();
      lines.push(...lineObjects);
    }
    return lines;
  }

  private parseLine(): StoryLine[] {
    this.currentCharacterName = undefined;
    const lineObjects: StoryLine[] = [];
    let lineText = '';
    let hasAnimText = false;
    let hasSticker = false;
    let hasHeader = false;
    let hasDelay = false;
    let hasPopup = false;
    const tagsOnThisLine: { name: string; params: Record<string, string>; original: string }[] = [];

    while (!this.isType(TokenType.NEWLINE) && !this.isType(TokenType.EOF)) {
      if (this.isType(TokenType.LEFT_BRACKET)) {
        const tag = this.parseTag();
        tagsOnThisLine.push(tag);
        if (tag.name.toLowerCase() === 'animtext') hasAnimText = true;
        if (tag.name.toLowerCase() === 'sticker') hasSticker = true;
        if (tag.name.toLowerCase() === 'header') hasHeader = true;
        if (tag.name.toLowerCase() === 'delay') hasDelay = true;
        if (tag.name.toLowerCase() === 'popupdialog' || tag.name.toLowerCase() === 'narration') hasPopup = true;
      } else if (this.isType(TokenType.TEXT)) {
        lineText += this.eat(TokenType.TEXT).value;
      } else {
        lineText += this.currentToken.value;
        this.eat(this.currentToken.type);
      }
    }

    if (this.isType(TokenType.NEWLINE)) {
      this.eat(TokenType.NEWLINE);
    }

    // Process tags
    for (const tag of tagsOnThisLine) {
      const storyLine = this.createStoryLineFromTag(tag, lineText);
      if (storyLine) {
        lineObjects.push(storyLine);
      }
    }

    // Process dialogue
    const rawDialogueText = lineText.trim();
    if (rawDialogueText && rawDialogueText !== 'undefined' && !hasAnimText && !hasHeader && !hasDelay && !hasPopup) {
      const resolvedText = resolveStoryVariablesInText(rawDialogueText);
      const resolvedCharName = this.currentCharacterName ? resolveStoryVariablesInText(this.currentCharacterName) : undefined;
      lineObjects.push({
        type: 'dialogue',
        characterName: resolvedCharName,
        text: normalizeInlineTags(resolvedText)
      });
    }

    return lineObjects;
  }

  private parseTag(): { name: string; params: Record<string, string>; original: string } {
    const startPos = this.lexer.pos;
    this.eat(TokenType.LEFT_BRACKET);
    
    let tagName = '';
    if (this.isType(TokenType.IDENTIFIER)) {
      tagName = this.eat(TokenType.IDENTIFIER).value;
    }

    const params: Record<string, string> = {};

    const addParam = (k: string, v: string) => {
      if (!k) return;
      const resolvedVal = resolveStoryValue(v);
      params[k.toLowerCase()] = resolvedVal;
    };

    while (!this.isType(TokenType.RIGHT_BRACKET) && !this.isType(TokenType.EOF) && !this.isType(TokenType.NEWLINE)) {
      if (this.isType(TokenType.LEFT_PAREN)) {
        this.eat(TokenType.LEFT_PAREN);
        while (!this.isType(TokenType.RIGHT_PAREN) && !this.isType(TokenType.EOF) && !this.isType(TokenType.NEWLINE)) {
          if (this.isType(TokenType.IDENTIFIER) || this.isType(TokenType.STRING)) {
            const tokenVal = this.currentToken.value;
            const tokenType = this.currentToken.type;
            this.eat(tokenType);

            if (this.isType(TokenType.EQUALS)) {
              this.eat(TokenType.EQUALS);
              if (this.isType(TokenType.STRING) || this.isType(TokenType.IDENTIFIER)) {
                addParam(tokenVal, this.currentToken.value);
                this.eat(this.currentToken.type);
              }
            } else {
              addParam('_direct', tokenVal);
              if (!params['name']) addParam('name', tokenVal);
              if (!params['time']) addParam('time', tokenVal);
              if (!params['image']) addParam('image', tokenVal);
              if (!params['key']) addParam('key', tokenVal);
            }
          } else if (this.isType(TokenType.COMMA)) {
            this.eat(TokenType.COMMA);
          } else {
            this.eat(this.currentToken.type);
          }
        }
        if (this.isType(TokenType.RIGHT_PAREN)) {
          this.eat(TokenType.RIGHT_PAREN);
        }
      } else if (this.isType(TokenType.EQUALS)) {
        this.eat(TokenType.EQUALS);
        if (this.isType(TokenType.STRING) || this.isType(TokenType.IDENTIFIER)) {
          const val = this.currentToken.value;
          this.eat(this.currentToken.type);
          addParam('name', val);
          addParam('image', val);
          addParam('key', val);
          addParam('_direct', val);
        }
      } else if (this.isType(TokenType.IDENTIFIER) || this.isType(TokenType.STRING)) {
        const tokenVal = this.currentToken.value;
        const tokenType = this.currentToken.type;
        this.eat(tokenType);

        if (this.isType(TokenType.EQUALS)) {
          this.eat(TokenType.EQUALS);
          if (this.isType(TokenType.STRING) || this.isType(TokenType.IDENTIFIER)) {
            addParam(tokenVal, this.currentToken.value);
            this.eat(this.currentToken.type);
          }
        } else {
          addParam('_direct', tokenVal);
        }
      } else if (this.isType(TokenType.COMMA)) {
        this.eat(TokenType.COMMA);
      } else {
        this.eat(this.currentToken.type);
      }
    }

    if (this.isType(TokenType.RIGHT_BRACKET)) {
      this.eat(TokenType.RIGHT_BRACKET);
    }

    const endPos = this.lexer.pos;
    const original = this.lexer.input.substring(startPos, endPos);

    return { name: tagName, params, original };
  }

  private parseTimeParam(...vals: (string | undefined)[]): number | undefined {
    for (const val of vals) {
      if (val !== undefined && val !== null && val !== '') {
        const num = parseFloat(val);
        if (!isNaN(num)) {
          return num >= 100 ? num / 1000 : num;
        }
      }
    }
    return undefined;
  }

  /** Булев параметр тега: `true/false`, `1/0`, `yes/no`. */
  private parseBooleanParam(value: string | undefined, fallback = false): boolean {
    if (value === undefined || value === null || value === '') return fallback;
    const v = String(value).trim().toLowerCase();
    return !(v === 'false' || v === '0' || v === 'no' || v === 'off');
  }

  /**
   * `screenadapt` — режим вписывания картинки в кадр. В корпусе встречаются
   * `coverall` (заполнить кадр, дефолт) и `showall` (показать целиком).
   * Наружу отдаём только boolean: `true` = показать целиком (object-contain),
   * `false` = заполнить кадр (object-cover).
   */
  private parseScreenAdapt(value: string | undefined): boolean {
    if (value === undefined || value === null || value === '') return false;
    const v = String(value).trim().toLowerCase();
    if (v === 'showall' || v === 'contain' || v === 'show') return true;
    if (v === 'coverall' || v === 'cvoerall' || v === 'cover') return false;
    return this.parseBooleanParam(value);
  }

  private createStoryLineFromTag(tag: { name: string; params: Record<string, string>; original: string }, lineText: string): StoryLine | null {
    const { name: tagName, params, original } = tag;
    const lowerTagName = tagName.toLowerCase();

    if (lowerTagName === 'name') {
      this.currentCharacterName = params.name || params._direct || this.currentCharacterName;
      return null;
    }

    switch (lowerTagName) {
      case 'header':
        return { type: 'header', originalTag: original };

      case 'character':
      case 'charslot':
        return {
          type: 'character',
          assetName: params.name,
          assetName2: params.name2,
          slot: params.slot,
          focus: params.focus !== undefined
            ? (/^-?\d+$/.test(String(params.focus).trim())
                ? parseInt(String(params.focus).trim(), 10)
                : String(params.focus).trim().toLowerCase())
            : undefined,
          duration: this.parseTimeParam(params.duration, params.fadetime, params.time),
          posFrom: params.posfrom,
          posTo: params.posto,
          aFrom: params.afrom !== undefined ? parseFloat(params.afrom) : undefined,
          aTo: params.ato !== undefined ? parseFloat(params.ato) : undefined,
          block: params.block === 'true' || params.isblock === 'true',
          originalTag: original
        };

      case 'characteraction':
        return {
          type: 'characteraction',
          assetName: params.name,
          actionType: params.type,
          xpos: params.xpos ? parseFloat(params.xpos) : undefined,
          ypos: params.ypos ? parseFloat(params.ypos) : undefined,
          direction: params.direction,
          duration: this.parseTimeParam(params.fadetime, params.duration, params.time),
          block: params.block === 'true' || params.isblock === 'true',
          originalTag: original
        };

      case 'clearchars':
        return {
          type: 'clearchars',
          duration: this.parseTimeParam(params.fadetime, params.duration),
          originalTag: original
        };

      case 'charactertween':
      case 'tween':
        return {
          type: 'charactertween',
          assetName: params.name,
          slot: params.slot,
          xFrom: params.xfrom !== undefined ? parseFloat(params.xfrom) : undefined,
          xTo: params.xto !== undefined ? parseFloat(params.xto) : undefined,
          yFrom: params.yfrom !== undefined ? parseFloat(params.yfrom) : undefined,
          yTo: params.yto !== undefined ? parseFloat(params.yto) : undefined,
          xScaleFrom: params.xscalefrom !== undefined ? parseFloat(params.xscalefrom) : undefined,
          xScaleTo: params.xscaleto !== undefined ? parseFloat(params.xscaleto) : undefined,
          yScaleFrom: params.yscalefrom !== undefined ? parseFloat(params.yscalefrom) : undefined,
          yScaleTo: params.yscaleto !== undefined ? parseFloat(params.yscaleto) : undefined,
          aFrom: params.afrom !== undefined ? parseFloat(params.afrom) : undefined,
          aTo: params.ato !== undefined ? parseFloat(params.ato) : undefined,
          duration: this.parseTimeParam(params.duration, params.fadetime),
          ease: params.ease,
          block: params.block === 'true',
          originalTag: original
        };

      case 'characterlight':
        return {
          type: 'characterlight',
          assetName: params.name,
          color: params.color,
          duration: this.parseTimeParam(params.duration, params.fadetime),
          originalTag: original
        };

      case 'charactercutin':
        return {
          type: 'charactercutin',
          assetName: params.name,
          block: params.block === 'true',
          duration: this.parseTimeParam(params.fadetime, params.duration),
          fadestyle: params.fadestyle,
          offsetx: params.offsetx ? parseFloat(params.offsetx) : undefined,
          style: params.style,
          widgetID: params.widgetid,
          width: params.width ? parseFloat(params.width) : undefined,
          originalTag: original
        };

      case 'background':
        return {
          type: 'background',
          assetName: params.image || params.name || params.file || params.src || params.texture || params.picture || params.bg || params._direct,
          block: params.block === 'true',
          duration: this.parseTimeParam(params.fadetime, params.time, params.duration),
          height: params.height ? parseFloat(params.height) : undefined,
          width: params.width ? parseFloat(params.width) : undefined,
          x: params.x ? parseFloat(params.x) : undefined,
          y: params.y ? parseFloat(params.y) : undefined,
          xScale: params.xscale ? parseFloat(params.xscale) : undefined,
          yScale: params.yscale ? parseFloat(params.yscale) : undefined,
          screenadapt: this.parseScreenAdapt(params.screenadapt),
          originalTag: original
        };

      case 'backgroundtween':
        return {
          type: 'backgroundtween',
          assetName: params.image || params.name || params.file || params.src || params.texture || params.picture || params.bg || params._direct,
          xScale: params.xscale ? parseFloat(params.xscale) : undefined,
          yScale: params.yscale ? parseFloat(params.yscale) : undefined,
          xScaleFrom: params.xscalefrom !== undefined ? parseFloat(params.xscalefrom) : undefined,
          yScaleFrom: params.yscalefrom !== undefined ? parseFloat(params.yscalefrom) : undefined,
          xScaleTo: params.xscaleto !== undefined ? parseFloat(params.xscaleto) : (params.xscale !== undefined ? parseFloat(params.xscale) : undefined),
          yScaleTo: params.yscaleto !== undefined ? parseFloat(params.yscaleto) : (params.yscale !== undefined ? parseFloat(params.yscale) : undefined),
          x: params.x !== undefined ? parseFloat(params.x) : undefined,
          y: params.y !== undefined ? parseFloat(params.y) : undefined,
          xFrom: params.xfrom !== undefined ? parseFloat(params.xfrom) : undefined,
          xTo: params.xto !== undefined ? parseFloat(params.xto) : (params.x !== undefined ? parseFloat(params.x) : undefined),
          yFrom: params.yfrom !== undefined ? parseFloat(params.yfrom) : undefined,
          yTo: params.yto !== undefined ? parseFloat(params.yto) : (params.y !== undefined ? parseFloat(params.y) : undefined),
          duration: this.parseTimeParam(params.duration, params.fadetime),
          ease: params.ease,
          block: params.block === 'true',
          screenadapt: this.parseScreenAdapt(params.screenadapt),
          originalTag: original
        };

      case 'image':
        return {
          type: 'image',
          assetName: params.image || params.name || params.file || params.src || params.texture || params.picture || params.cg || params.bg || params._direct,
          duration: this.parseTimeParam(params.fadetime, params.time, params.duration),
          x: params.x ? parseFloat(params.x) : undefined,
          y: params.y ? parseFloat(params.y) : undefined,
          xScale: params.xscale ? parseFloat(params.xscale) : undefined,
          yScale: params.yscale ? parseFloat(params.yscale) : undefined,
          screenadapt: this.parseScreenAdapt(params.screenadapt),
          block: params.block === 'true',
          ease: params.ease,
          originalTag: original
        };

      case 'imagetween':
        return {
          type: 'imagetween',
          assetName: params.image || params.name || params.file || params.src || params.texture || params.picture || params.cg || params.bg || params._direct,
          xScale: params.xscale ? parseFloat(params.xscale) : undefined,
          yScale: params.yscale ? parseFloat(params.yscale) : undefined,
          xScaleFrom: params.xscalefrom !== undefined ? parseFloat(params.xscalefrom) : undefined,
          yScaleFrom: params.yscalefrom !== undefined ? parseFloat(params.yscalefrom) : undefined,
          xScaleTo: params.xscaleto !== undefined ? parseFloat(params.xscaleto) : (params.xscale !== undefined ? parseFloat(params.xscale) : undefined),
          yScaleTo: params.yscaleto !== undefined ? parseFloat(params.yscaleto) : (params.yscale !== undefined ? parseFloat(params.yscale) : undefined),
          x: params.x !== undefined ? parseFloat(params.x) : undefined,
          y: params.y !== undefined ? parseFloat(params.y) : undefined,
          xFrom: params.xfrom !== undefined ? parseFloat(params.xfrom) : undefined,
          xTo: params.xto !== undefined ? parseFloat(params.xto) : (params.x !== undefined ? parseFloat(params.x) : undefined),
          yFrom: params.yfrom !== undefined ? parseFloat(params.yfrom) : undefined,
          yTo: params.yto !== undefined ? parseFloat(params.yto) : (params.y !== undefined ? parseFloat(params.y) : undefined),
          duration: this.parseTimeParam(params.duration, params.fadetime),
          ease: params.ease,
          tiled: params.tiled === 'true',
          screenadapt: this.parseScreenAdapt(params.screenadapt),
          block: params.block === 'true',
          originalTag: original
        };

      case 'hideimage':
        return {
          type: 'hideimage',
          duration: this.parseTimeParam(params.fadetime, params.time),
          block: params.block === 'true',
          originalTag: original
        };

      case 'clearimage':
      case 'clearimages':
        return {
          type: 'clearimage',
          duration: this.parseTimeParam(params.fadetime, params.time),
          originalTag: original
        };

      case 'cameraeffect':
        return {
          type: 'cameraeffect',
          effect: params.effect,
          duration: this.parseTimeParam(params.fadetime, params.duration),
          a: params.amount ? parseFloat(params.amount) : undefined,
          keep: params.keep === 'true',
          block: params.block === 'true',
          originalTag: original
        };

      case 'camerashake': {
        // В корпусе duration — секунды (0.3/0.5/1), но есть и 500/800 мс:
        // parseTimeParam переводит такие значения в секунды.
        const parsedDur = this.parseTimeParam(params.duration, params.time, params.fadetime);
        const parsedX = params.xstrength !== undefined ? parseFloat(params.xstrength) : undefined;
        const parsedY = params.ystrength !== undefined ? parseFloat(params.ystrength) : undefined;
        const parsedVibrato = params.vibrato !== undefined ? parseFloat(params.vibrato) : undefined;

        return {
          type: 'camerashake',
          duration: parsedDur !== undefined && !isNaN(parsedDur) ? parsedDur : 0.15,
          xstrength: parsedX !== undefined && !isNaN(parsedX) ? parsedX : 5,
          ystrength: parsedY !== undefined && !isNaN(parsedY) ? parsedY : 5,
          vibrato: parsedVibrato !== undefined && !isNaN(parsedVibrato) ? parsedVibrato : 30,
          randomness: params.randomness ? parseFloat(params.randomness) : 0,
          fadeout: params.fadeout === 'true',
          block: params.block === 'true',
          originalTag: original
        };
      }

      case 'cameratween':
        return {
          type: 'cameratween',
          x: params.x ? parseFloat(params.x) : undefined,
          y: params.y ? parseFloat(params.y) : undefined,
          z: params.z ? parseFloat(params.z) : undefined,
          scale: params.scale ? parseFloat(params.scale) : undefined,
          duration: this.parseTimeParam(params.duration, params.fadetime),
          ease: params.ease,
          block: params.block === 'true',
          originalTag: original
        };

      case 'cameraset':
        return {
          type: 'cameraset',
          x: params.x ? parseFloat(params.x) : undefined,
          y: params.y ? parseFloat(params.y) : undefined,
          z: params.z ? parseFloat(params.z) : undefined,
          scale: params.scale ? parseFloat(params.scale) : undefined,
          originalTag: original
        };

      case 'shake':
        return {
          type: 'shake',
          duration: this.parseTimeParam(params.time, params.duration) ?? 0.15,
          originalTag: original
        };

      case 'flash':
        return {
          type: 'flash',
          duration: this.parseTimeParam(params.time, params.fadetime, params.duration) ?? 0.3,
          color: params.color,
          r: params.r ? parseFloat(params.r) : undefined,
          g: params.g ? parseFloat(params.g) : undefined,
          b: params.b ? parseFloat(params.b) : undefined,
          a: params.a ? parseFloat(params.a) : undefined,
          originalTag: original
        };

      case 'blocker':
        return {
          type: 'blocker',
          a: params.a !== undefined ? parseFloat(params.a) : 1,
          r: params.r !== undefined ? parseFloat(params.r) : 0,
          g: params.g !== undefined ? parseFloat(params.g) : 0,
          b: params.b !== undefined ? parseFloat(params.b) : 0,
          initr: params.initr !== undefined ? parseFloat(params.initr) : (params.rfrom !== undefined ? parseFloat(params.rfrom) : undefined),
          initg: params.initg !== undefined ? parseFloat(params.initg) : (params.gfrom !== undefined ? parseFloat(params.gfrom) : undefined),
          initb: params.initb !== undefined ? parseFloat(params.initb) : (params.bfrom !== undefined ? parseFloat(params.bfrom) : undefined),
          inita: params.inita !== undefined ? parseFloat(params.inita) : (params.afrom !== undefined ? parseFloat(params.afrom) : undefined),
          duration: this.parseTimeParam(params.fadetime, params.duration) ?? 0,
          block: params.block === 'true',
          ease: params.ease,
          originalTag: original
        };

      case 'playmusic':
        return {
          type: 'music',
          assetName: params.key || params.intro || params.name,
          introAssetName: params.key ? params.intro : undefined,
          volume: params.volume ? parseFloat(params.volume) : 1,
          delay: this.parseTimeParam(params.delay),
          originalTag: original
        };

      case 'stopmusic':
        return {
          type: 'stop_music',
          duration: this.parseTimeParam(params.fadetime, params.time),
          originalTag: original
        };

      case 'playsound':
        return {
          type: 'sound',
          assetName: params.key || params.name,
          volume: params.volume ? parseFloat(params.volume) : 1,
          delay: this.parseTimeParam(params.delay, params.Delay),
          channel: params.channel,
          loop: params.loop === 'true',
          block: params.block === 'true',
          originalTag: original
        };

      case 'stopsound':
        return {
          type: 'stop_sound',
          channel: params.channel,
          duration: this.parseTimeParam(params.fadetime, params.time),
          originalTag: original
        };

      case 'playvoice':
        return {
          type: 'voice',
          assetName: params.voice || params.key || params.name,
          volume: params.volume ? parseFloat(params.volume) : 1,
          originalTag: original
        };

      case 'stopvoice':
        return {
          type: 'stop_voice',
          duration: this.parseTimeParam(params.fadetime),
          originalTag: original
        };

      case 'dialog':
        return {
          type: 'dialog',
          duration: this.parseTimeParam(params.fadetime, params.time),
          style: params.style,
          active: params.hide === 'true' ? false : true,
          originalTag: original
        };

      case 'delay':
        return {
          type: 'delay',
          duration: this.parseTimeParam(params.time, params._direct) ?? 0,
          originalTag: original
        };

      case 'decision':
        return {
          type: 'decision',
          options: params.options
            ? params.options.split(';').map((option) => normalizeInlineTags(option.trim()))
            : [],
          values: params.values ? params.values.split(';').map(s => s.trim()) : [],
          originalTag: original
        };

      case 'predicate':
        return {
          type: 'predicate',
          references: params.references ? params.references.split(';').map(s => s.trim()) : [],
          originalTag: original
        };

      case 'subtitle':
        return {
          type: 'subtitle',
          text: params.text,
          x: params.x ? parseFloat(params.x) : undefined,
          y: params.y ? parseFloat(params.y) : undefined,
          alignment: params.alignment,
          size: params.size ? parseFloat(params.size) : undefined,
          duration: this.parseTimeParam(params.delay, params.duration),
          width: params.width ? parseFloat(params.width) : undefined,
          originalTag: original
        };

      case 'subtitleset':
      case 'subtitleclear':
        return {
          type: 'subtitleclear',
          originalTag: original
        };

      case 'sticker':
        return {
          type: 'sticker',
          id: params.id,
          text: params.text,
          x: params.x ? parseFloat(params.x) : undefined,
          y: params.y ? parseFloat(params.y) : undefined,
          alignment: params.alignment,
          size: params.size ? parseFloat(params.size) : undefined,
          width: params.width ? parseFloat(params.width) : undefined,
          delay: this.parseTimeParam(params.delay),
          duration: this.parseTimeParam(params.duration, params.time),
          block: params.block === 'true',
          multi: params.multi === 'true',
          originalTag: original
        };

      case 'stickerclear':
        return {
          type: 'stickerclear',
          originalTag: original
        };

      case 'animtext': {
        let processedText = lineText.trim();
        processedText = processedText.replace(/<\/>\s*<p=\d+>/gi, '\\n');
        processedText = processedText.replace(/<\/>/gi, '\\n');
        processedText = processedText.replace(/<[^>]*>/g, '');
        processedText = processedText.replace(/(\\n)+$/, '');
        
        return {
          type: 'animtext',
          id: params.id,
          assetName: params.name,
          style: params.style,
          pos: params.pos,
          duration: this.parseTimeParam(params.duration, params.fadetime, params.time, params.showtime) ?? 1.5,
          block: params.block === 'true' || params.isblock === 'true',
          text: processedText,
          originalTag: original
        };
      }

      case 'animtextclean':
        return {
          type: 'animtextclean',
          originalTag: original
        };

      case 'playeffect':
      case 'stopeffect':
        return {
          type: lowerTagName === 'playeffect' ? 'playeffect' : 'stopeffect',
          effect: params.effect || params.name,
          layer: params.layer ? parseInt(params.layer, 10) : undefined,
          x: params.x !== undefined ? parseFloat(params.x) : undefined,
          y: params.y !== undefined ? parseFloat(params.y) : undefined,
          xTo: params.xto !== undefined ? parseFloat(params.xto) : undefined,
          yTo: params.yto !== undefined ? parseFloat(params.yto) : undefined,
          moveTime: params.movetime !== undefined ? parseFloat(params.movetime) : undefined,
          delay: this.parseTimeParam(params.delay),
          duration: this.parseTimeParam(params.fadetime, params.duration, params.time),
          fadeType: params.fadetype,
          key: params.key,
          block: params.block === 'true',
          originalTag: original
        };

      case 'effect':
        // `[effect]` без имени снимает наложенные эффекты.
        return {
          type: 'playeffect',
          effect: params.effect || params.name,
          layer: params.layer ? parseInt(params.layer, 10) : undefined,
          x: params.x !== undefined ? parseFloat(params.x) : undefined,
          y: params.y !== undefined ? parseFloat(params.y) : undefined,
          xTo: params.xto !== undefined ? parseFloat(params.xto) : undefined,
          yTo: params.yto !== undefined ? parseFloat(params.yto) : undefined,
          moveTime: params.movetime !== undefined ? parseFloat(params.movetime) : undefined,
          delay: this.parseTimeParam(params.delay),
          duration: this.parseTimeParam(params.fadetime, params.duration, params.time),
          fadeType: params.fadetype,
          key: params.key,
          rox: params.rox !== undefined ? parseFloat(params.rox) : undefined,
          roy: params.roy !== undefined ? parseFloat(params.roy) : undefined,
          roz: params.roz !== undefined ? parseFloat(params.roz) : undefined,
          flip: params.flip !== undefined
            ? (/^(true|false)$/i.test(params.flip) ? params.flip.toLowerCase() === 'true' : parseFloat(params.flip))
            : undefined,
          block: params.block === 'true',
          originalTag: original
        };

      case 'playvideo':
      case 'video':
        return {
          type: 'playvideo',
          src: params.res || params.src || params.name || params.file,
          duration: this.parseTimeParam(params.fadeoutdelay, params.duration, params.time),
          block: params.block !== 'false',
          originalTag: original
        };

      case 'popup':
        return {
          type: 'popup',
          title: params.title,
          text: params.text,
          originalTag: original
        };

      case 'multiline':
        // `[multiline(name="罗季昂")]текст` — имя говорящего для реплики в
        // той же строке; без него реплика уходила в «Рассказчик».
        if (params.name || params._direct) {
          this.currentCharacterName = params.name || params._direct;
        }
        return {
          type: 'multiline',
          active: params.active !== 'false',
          originalTag: original
        };

      case 'largetext':
        return {
          type: 'largetext',
          text: params.text,
          size: params.size ? parseFloat(params.size) : undefined,
          originalTag: original
        };

      case 'color':
        return {
          type: 'color',
          color: params.color,
          originalTag: original
        };

      case 'soundvolume':
        return {
          type: 'soundvolume',
          volume: params.volume !== undefined ? parseFloat(params.volume) : 1,
          channel: params.channel,
          duration: this.parseTimeParam(params.fadetime, params.time, params.duration),
          originalTag: original
        };

      case 'avgdisplay':
        return {
          type: 'avgdisplay',
          id: params.id,
          style: params.style,
          assetName: params.name,
          slot: params.slot,
          layer: params.layer !== undefined ? parseInt(params.layer, 10) : undefined,
          originalTag: original
        };

      case 'cgitem':
        return {
          type: 'cgitem',
          assetName: params.image || params.name,
          sFrom: params.sfrom !== undefined ? parseFloat(params.sfrom) : undefined,
          sTo: params.sto !== undefined ? parseFloat(params.sto) : undefined,
          sDuration: params.sduration !== undefined ? parseFloat(params.sduration) : undefined,
          style: params.style,
          layer: params.layer !== undefined ? parseInt(params.layer, 10) : undefined,
          originalTag: original
        };

      case 'hidecgitem':
        return {
          type: 'hidecgitem',
          assetName: params.image || params.name,
          originalTag: original
        };

      case 'curtain':
        return {
          type: 'curtain',
          direction: params.direction,
          fillFrom: params.fillfrom !== undefined ? parseFloat(params.fillfrom) : undefined,
          fillTo: params.fillto !== undefined ? parseFloat(params.fillto) : undefined,
          grad: params.grad === 'true',
          duration: this.parseTimeParam(params.fadetime, params.duration, params.time),
          originalTag: original
        };

      case 'focusout':
        return {
          type: 'focusout',
          duration: this.parseTimeParam(params.duration, params.time, params.fadetime),
          focusType: params.type,
          from: params.from !== undefined ? parseFloat(params.from) : undefined,
          to: params.to !== undefined ? parseFloat(params.to) : undefined,
          block: params.block === 'true',
          originalTag: original
        };

      case 'interlude':
        return {
          type: 'interlude',
          maskid: params.maskid,
          interludeSize: params.size,
          tsFrom: params.tsfrom,
          tsTo: params.tsto,
          tsDuration: params.tsduration !== undefined ? parseFloat(params.tsduration) : undefined,
          switch: params.switch !== undefined ? params.switch === 'true' : undefined,
          style: params.style,
          offset: params.offset,
          channel: params.channel,
          clear: params.clear === 'true',
          interludeType: params.type !== undefined ? parseInt(params.type, 10) : undefined,
          slot: params.slot,
          pFrom: params.pfrom,
          pTo: params.pto,
          assetName: params.name,
          duration: this.parseTimeParam(params.duration, params.time),
          aFrom: params.afrom !== undefined ? parseFloat(params.afrom) : undefined,
          aTo: params.ato !== undefined ? parseFloat(params.ato) : undefined,
          originalTag: original
        };

      case 'narration':
        return {
          type: 'subtitle',
          text: normalizeInlineTags(
            (params.text || lineText.trim() || '').replace(/<[^>]*>/g, '')
          ),
          originalTag: original
        };

      case 'popupdialog':
        return {
          type: 'popup',
          title: params.dialoghead || params.title,
          text: normalizeInlineTags(
            (params.text || lineText.trim() || '').replace(/<[^>]*>/g, '')
          ),
          originalTag: original
        };

      case 'musicvolume':
        return {
          type: 'soundvolume',
          volume: params.volume !== undefined ? parseFloat(params.volume) : 1,
          channel: 'music',
          duration: this.parseTimeParam(params.fadetime, params.time, params.duration),
          originalTag: original
        };

      case 'bgeffect':
        // `[bgeffect(name="$eb_snow", layer=1)]` включает фоновый эффект,
        // `[bgeffect(layer=N)]` снимает слой N, пустой `[bgeffect]` без `layer`
        // снимает все фоновые слои (так сценарии очищают сцену перед сменой фона).
        return {
          type: 'bgeffect',
          assetName: params.name || params.effect || undefined,
          layer: params.layer !== undefined && params.layer !== '' ? parseInt(params.layer, 10) : undefined,
          x: params.x !== undefined ? parseFloat(params.x) : undefined,
          y: params.y !== undefined ? parseFloat(params.y) : undefined,
          flip: params.flip !== undefined
            ? (/^(true|false)$/i.test(params.flip) ? params.flip.toLowerCase() === 'true' : parseFloat(params.flip))
            : undefined,
          delay: this.parseTimeParam(params.delay),
          duration: this.parseTimeParam(params.fadetime, params.duration, params.time),
          fadeType: params.fadetype,
          originalTag: original
        };

      case 'gridbg':
      case 'largebg':
      case 'verticalbg':
        return {
          type: 'background',
          assetName: params.image || params.name || params.bgid || params.id || params._direct,
          duration: this.parseTimeParam(params.fadetime, params.time, params.duration),
          block: params.block === 'true',
          originalTag: original
        };

      case 'largebgtween':
        return {
          type: 'backgroundtween',
          assetName: params.image || params.name || params.bgid || params.id || params._direct,
          duration: this.parseTimeParam(params.duration, params.fadetime, params.time),
          ease: params.ease,
          block: params.block === 'true',
          originalTag: original
        };

      case 'playanim':
        return {
          type: 'characteraction',
          assetName: params.name,
          actionType: params.anim || params.type || 'play',
          duration: this.parseTimeParam(params.fadetime, params.duration, params.time),
          block: params.block === 'true',
          originalTag: original
        };

      case 'camerafocusto':
      case 'camerascale':
        return {
          type: 'cameratween',
          // `scale` бывает числом, но в корпусе почти всегда именованный:
          // CLOSE / MID / FAR / DEFAULT. parseFloat("CLOSE") давал NaN,
          // из-за чего `scale(NaN)` отбрасывался браузером и зум не работал.
          scale: params.scale ? (() => {
            const numeric = parseFloat(params.scale);
            if (Number.isFinite(numeric)) return numeric;
            const named: Record<string, number> = {
              close: 1.2,
              mid: 1.12,
              far: 1.05,
              default: 1,
            };
            return named[params.scale.trim().toLowerCase()];
          })() : undefined,
          duration: this.parseTimeParam(params.duration, params.fadetime, params.time),
          ease: params.ease,
          block: params.block === 'true',
          originalTag: original
        };

      case 'div':
        return {
          type: 'header',
          originalTag: original
        };

      case 'stickertween': {
        // `[stickertween]` — анимация уже показанного стикера (прозрачность
        // или сдвиг), а не новая реплика. Без текста подстановка `id` выводила
        // на экран «stA» и вешала плеер на ожидании клика (act55side_07_end).
        if (!params.text) {
          // Гашение (`afrom=1 → ato=0`) снимает стикер. Иначе несколько
          // реплик с `multi=true` в одном месте (воспоминания в
          // act55side_10_beg) оставались висеть и накладывались друг на друга.
          const fadesOut =
            params.ato !== undefined && parseFloat(params.ato) === 0;
          if (fadesOut && params.id) {
            return {
              type: 'sticker',
              id: params.id,
              duration: this.parseTimeParam(
                params.aduration,
                params.pduration,
                params.duration
              ),
              block: params.block === 'true',
              originalTag: original
            };
          }
          return { type: 'unknown', originalTag: original };
        }
        return {
          type: 'sticker',
          id: params.id,
          text: params.text,
          x: params.x ? parseFloat(params.x) : undefined,
          y: params.y ? parseFloat(params.y) : undefined,
          size: params.size ? parseFloat(params.size) : undefined,
          duration: this.parseTimeParam(params.duration, params.time),
          block: params.block === 'true',
          originalTag: original
        };
      }

      case 'emoji':
      case 'timersticker':
        // `emoji` — пузырь выражения у персонажа, `timersticker` — служебный
        // таймер. Это не текстовые стикеры: их внутренние имена не должны
        // попадать на экран как реплика и останавливать чтение.
        if (!params.text) {
          return { type: 'unknown', originalTag: original };
        }
        return {
          type: 'sticker',
          id: params.id,
          text: params.text,
          x: params.x ? parseFloat(params.x) : undefined,
          y: params.y ? parseFloat(params.y) : undefined,
          size: params.size ? parseFloat(params.size) : undefined,
          duration: this.parseTimeParam(params.duration, params.time),
          block: params.block === 'true',
          originalTag: original
        };

      case 'theater':
        return {
          type: 'cameraeffect',
          effect: 'Theater',
          duration: this.parseTimeParam(params.duration, params.fadetime),
          block: params.block === 'true',
          originalTag: original
        };

      case 'imagerotate':
        return {
          type: 'imagetween',
          assetName: params.image || params.name,
          duration: this.parseTimeParam(params.duration, params.fadetime),
          ease: params.ease,
          block: params.block === 'true',
          originalTag: original
        };

      case 'foginview':
      case 'fognotinview':
        return {
          type: 'cameraeffect',
          effect: lowerTagName === 'foginview' ? 'FogIn' : 'FogOut',
          duration: this.parseTimeParam(params.duration, params.fadetime),
          block: params.block === 'true',
          originalTag: original
        };

      case 'finisheffect':
        // `[finisheffect(key="...")]` гасит конкретный эффект `[effect]`:
        // матчим по `key`, если он есть, иначе — по имени префаба.
        return {
          type: 'stopeffect',
          effect: params.key || params.name || params.effect,
          key: params.key,
          layer: params.layer ? parseInt(params.layer, 10) : undefined,
          duration: this.parseTimeParam(params.duration, params.fadetime, params.time),
          block: params.block === 'true',
          originalTag: original
        };

      case 'createeffect':
      case 'glitchtween':
        // Боевые привязки (`id=`/`key=`) — без визуального префаба.
        if (!params.effect && !params.name && !params.type) {
          return { type: 'unknown', originalTag: original };
        }
        return {
          type: 'playeffect',
          effect: params.effect || params.name || params.type,
          layer: params.layer ? parseInt(params.layer, 10) : undefined,
          x: params.x !== undefined ? parseFloat(params.x) : undefined,
          y: params.y !== undefined ? parseFloat(params.y) : undefined,
          xTo: params.xto !== undefined ? parseFloat(params.xto) : undefined,
          yTo: params.yto !== undefined ? parseFloat(params.yto) : undefined,
          moveTime: params.movetime !== undefined ? parseFloat(params.movetime) : undefined,
          duration: this.parseTimeParam(params.duration, params.fadetime, params.time),
          block: params.block === 'true',
          originalTag: original
        };

      case 'resetcamera':
        return {
          type: 'cameraset',
          x: 0,
          y: 0,
          z: 0,
          scale: 1,
          duration: this.parseTimeParam(params.time, params.duration, params.fadetime),
          originalTag: original
        };

      case 'move':
        return {
          type: 'characteraction',
          assetName: params.name || params.target,
          actionType: 'move',
          xpos: params.x !== undefined ? parseFloat(params.x) : (params.xpos !== undefined ? parseFloat(params.xpos) : undefined),
          ypos: params.y !== undefined ? parseFloat(params.y) : (params.ypos !== undefined ? parseFloat(params.ypos) : undefined),
          duration: this.parseTimeParam(params.duration, params.fadetime, params.time),
          block: params.block === 'true',
          originalTag: original
        };

      case 'title':
        return {
          type: 'header',
          originalTag: original
        };

      case 'spellsticker':
        return {
          type: 'sticker',
          id: params.id,
          text: normalizeInlineTags(params.text || params.name || params.id || ''),
          x: params.x ? parseFloat(params.x) : undefined,
          y: params.y ? parseFloat(params.y) : undefined,
          size: params.size ? parseFloat(params.size) : undefined,
          duration: this.parseTimeParam(params.duration, params.time),
          block: params.block === 'true',
          originalTag: original
        };

      case 'spellstickerclear':
        return {
          type: 'stickerclear',
          originalTag: original
        };

      case 'imgeffect':
      case 'warp':
      case 'focusparam':
        return {
          type: 'cameraeffect',
          effect: params.effect || params.type || lowerTagName,
          duration: this.parseTimeParam(params.duration, params.fadetime, params.time),
          block: params.block === 'true',
          originalTag: original
        };

      case 'setposition':
        return {
          type: 'characteraction',
          assetName: params.name,
          actionType: 'move',
          xpos: params.x !== undefined ? parseFloat(params.x) : undefined,
          ypos: params.y !== undefined ? parseFloat(params.y) : undefined,
          slot: params.slot,
          originalTag: original
        };

      default:
        return {
          type: 'unknown',
          assetName: params.name || params.image || params.key,
          originalTag: original
        };
    }
  }
}

export function parseStoryScript(script: string): StoryLine[] {
  const parser = new StoryParser(script);
  return parser.parse();
}
