import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importRegistry } from './builtins';
import type { ImportLimits } from './limits';

function run(fileName: string, contents: string | Uint8Array, limits?: Partial<ImportLimits>) {
  return importRegistry.run({ fileName, bytes: typeof contents === 'string' ? strToU8(contents) : contents, limits });
}

const freeplane = `<map version="freeplane 1.12.1"><node TEXT="设计交付" ID="c" COLOR="#314159">
  <font BOLD="true" SIZE="16"/><hook NAME="MapStyle"><node TEXT="不是正文"/></hook>
  <node ID="b" POSITION="top_or_left" LINK="https://example.org">
    <richcontent TYPE="NODE"><html><body><p>画<b>首页</b>草图</p></body></html></richcontent>
    <richcontent TYPE="NOTE"><html><body><p>先 <b>讨论</b> 一轮</p><p>再确认</p></body></html></richcontent>
    <arrowlink DESTINATION="a"/>
  </node>
  <node ID="a" POSITION="bottom_or_right" TEXT="评审" FOLDED="true" LINK="javascript:alert(1)"><node TEXT="反馈"/></node>
</node></map>`;
const manager = `<?xml version="1.0"?><ap:Map xmlns:ap="http://schemas.mindjet.com/MindManager/Application/2003">
 <ap:OneTopic><ap:Topic OId="c"><ap:Text PlainText="发布 &amp; 回归"/>
 <ap:SubTopics><ap:Topic OId="b"><ap:Text PlainText="部署"><ap:Font Color="FF005577"/></ap:Text><ap:Offset CX="-70"/>
 <ap:NotesGroup><ap:NotesXhtmlData PreviewPlainText="预览"><html><body><p>校验<strong>版本</strong>号</p></body></html></ap:NotesXhtmlData></ap:NotesGroup>
 <ap:Hyperlink Url="https://example.org/release"/>
 </ap:Topic></ap:SubTopics></ap:Topic></ap:OneTopic>
</ap:Map>`;
const mup = { formatVersion: 3, id: 'root', ideas: {
  1: { id: 1, title: '计划', ideas: {
    5: { id: 2, title: '工作', attr: { style: { background: '#345678' }, note: { text: '排优先级' } } },
    '-2': { id: 3, title: '家庭' },
    '1.5': { id: 4, title: '学习', attr: { collapsed: true } },
  } }, 2: { id: 5, title: '备选计划' },
}, links: [{ ideaIdFrom: 2, ideaIdTo: 4 }] };
function archive(text: string, entry = 'Document.xml') {
  return zipSync({ [entry]: strToU8(text) });
}

describe('第三方导图导入', () => {
  it('Freeplane 样式定义不是正文；保留富文本顺序、方向和安全链接，并重新关联箭头', () => {
    const result = run('交付.MM', freeplane);
    expect(result.format).toBe('freemind');
    expect(result.summary.topics).toBe(4);
    const sheet = result.document.sheets[0]!;
    const [right, left] = sheet.rootTopic.children.attached;
    expect(sheet.rootTopic.style).toMatchObject({ textColor: '#314159', fontWeight: 700, fontSize: 16 });
    expect(left).toMatchObject({ title: '画首页草图', href: 'https://example.org', notes: { plain: '先 讨论 一轮\n再确认' } });
    expect(right).toMatchObject({ title: '评审', collapsed: true, href: '' });
    expect(sheet.relationships[0]).toMatchObject({ end1Id: left!.id, end2Id: right!.id });
    expect(result.warnings.map((item) => item.code)).toContain('interchange-compatibility');
  });

  it('FreeMind 单侧分支和数字字符引用', () => {
    const sheet = run('旧版.mm', '<map><node TEXT="A"><node TEXT="&#x4e2d;" POSITION="left"/></node></map>').document.sheets[0]!;
    expect(sheet.structure).toBe('logic-left');
    expect(sheet.rootTopic.children.attached[0]!.title).toBe('中');
  });

  it('MindManager 只读取固定路径的结构文件，优先完整备注', () => {
    const result = run('发布.MMAP', archive(manager));
    expect(result.format).toBe('mindmanager');
    const root = result.document.sheets[0]!.rootTopic;
    expect(root.title).toBe('发布 & 回归');
    expect(result.document.sheets[0]!.structure).toBe('logic-left');
    expect(root.children.attached[0]!.style).toMatchObject({ textColor: '#005577' });
    expect(root.children.attached[0]).toMatchObject({ title: '部署', notes: { plain: '校验版本号' }, href: 'https://example.org/release' });
  });

  it('MindMup v3 跳过虚拟根、保留多个中心和跨节点联系，按浮点 rank 排序', () => {
    const result = run('计划.MUP', JSON.stringify(mup));
    expect(result.format).toBe('mindmup');
    const sheet = result.document.sheets[0]!;
    expect(sheet.rootTopic.title).toBe('计划');
    expect(sheet.floatingTopics.map((item) => item.title)).toEqual(['备选计划']);
    const children = sheet.rootTopic.children.attached;
    expect(children.map((item) => item.title)).toEqual(['学习', '家庭', '工作']);
    expect(children[0]!.collapsed).toBe(true);
    expect(children[2]).toMatchObject({ style: { fill: '#345678' }, notes: { plain: '排优先级' } });
    expect(sheet.relationships[0]).toMatchObject({ end1Id: children[2]!.id, end2Id: children[0]!.id });
  });

  it('MindMup v2 不跳过真正的根', () => {
    const result = run('计划.mup', JSON.stringify({ formatVersion: 2, ...mup.ideas[1] }));
    expect(result.document.sheets[0]!.rootTopic.title).toBe('计划');
  });

  it('百度脑图保留布局、标签、优先级、颜色、链接、备注和折叠，不请求外链图片', () => {
    const data = {
      template: 'right', root: { data: { text: '工作区' }, children: [{ data: {
        text: '校对', resource: ['编辑', '美术'], expandState: 'collapse', priority: 2,
        background: '#335577', 'font-weight': 'bold', note: '周五之前',
        hyperlink: 'https://example.org', image: 'https://example.org/private.png',
      } }] },
    };
    const result = run('脑图.KM', JSON.stringify(data));
    expect(result.format).toBe('kityminder');
    expect(result.assets).toEqual([]);
    const sheet = result.document.sheets[0]!;
    expect(sheet.structure).toBe('logic-right');
    expect(sheet.rootTopic.children.attached[0]).toMatchObject({
      title: '校对', labels: ['编辑', '美术'], collapsed: true,
      markers: [{ markerId: 'priority-2' }], style: { fill: '#335577', fontWeight: 700 },
      notes: { plain: '周五之前' }, href: 'https://example.org', image: null,
    });
  });

  it.each([
    ['bad.km', '{"root":{"data":{"text":"根"},"children":[null]}}'],
    ['bad.km', '{"root":{"data":{"text":"根"},"children":"not an array"}}'],
    ['code.mm', '#include <stdio.h>'],
    ['broken.mm', '<map><node TEXT="根"></map>'],
    ['empty.mm', '<map/>'],
    ['blank.mm', '<map><node/></map>'],
    ['secret.mm', '<map><node TEXT="根"><node TEXT="xx" ENCRYPTED_CONTENT="hidden"/></node></map>'],
    ['bad.mmap', archive(manager, '../Document.xml')],
    ['bad.mmap', archive('<Map><OneTopic><Topic/></OneTopic></Map>')],
    ['bad.mup', '{"title":"根","ideas":{"1":null}}'],
    ['bad.mup', '{"id":"root","formatVersion":3,"ideas":{}}'],
    ['bad.mup', '{"title":"根","ideas":{"oops":{}}}'],
    ['bad.mup', '{"unexpected":1}'],
  ] as const)('%s 畸形或不支持时整份拒绝', (name, data) => {
    expect(() => run(name, data)).toThrow();
  });
  it('拒绝虚报解压长度的 stored 条目', () => {
    const bytes = zipSync({ 'Document.xml': strToU8(manager) }, { level: 0 });
    // 单条目无 ZIP 注释，末尾 EOCD 记录指向中央目录。
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const directory = view.getUint32(bytes.length - 6, true);
    view.setUint32(directory + 24, 1, true);
    expect(() => run('虚报长度.mmap', bytes)).toThrow(/NOT_A_ZIP/);
  });

  it('不展开外部实体', () => {
    const xxe = '<!DOCTYPE map [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><map><node TEXT="&xxe;"/></map>';
    expect(run('安全.mm', xxe).document.sheets[0]!.rootTopic.title).toBe('&xxe;');
  });
  it('共用解压、条目、文件和节点限额', () => {
    expect(() => run('超限.mmap', archive(manager), { maxEntryBytes: 100 })).toThrow(/ENTRY_TOO_LARGE/);
    expect(() => run('超限.mmap', zipSync({ 'Document.xml': strToU8(manager), 'preview.png': strToU8('') }), { maxEntries: 1 })).toThrow(/TOO_MANY_ENTRIES/);
    expect(() => run('超限.mm', freeplane, { maxInputBytes: 8 })).toThrow(/FILE_TOO_LARGE/);
    expect(() => run('超限.mup', JSON.stringify(mup), { maxTopics: 3 })).toThrow(/TOO_MANY_TOPICS/);
    expect(() => run('深度.mup', '{"title":"a","ideas":{"1":'.repeat(300) + '{"title":"z"}' + '}}'.repeat(300))).toThrow();
  });
});
