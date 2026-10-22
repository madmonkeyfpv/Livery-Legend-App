import { describe, expect, it } from 'vitest';
import { parseCfg, readFallbacks, readFltSims } from '../src/parse/cfg';
import { parseXml, findAll, attr } from '../src/parse/xml';
import { parseModelXml } from '../src/msfs/modelXml';
import { joinPath, normPath, relativePath } from '../src/util/path';

describe('paths', () => {
  it('normalises backslashes and dot segments', () => {
    expect(normPath('a\\b\\..\\c/./d')).toBe('a/c/d');
    expect(joinPath('SimObjects/Airplanes/A/model', '..\\..\\B\\model\\x.gltf')).toBe('SimObjects/Airplanes/B/model/x.gltf');
  });
  it('keeps ups beyond the root', () => {
    expect(joinPath('a/b', '../../../c')).toBe('../c');
  });
  it('builds relative paths with backslashes', () => {
    expect(relativePath('SimObjects/Airplanes/X_l/texture.l', 'SimObjects/Airplanes/X/texture')).toBe('..\\..\\X\\texture');
    expect(relativePath('SimObjects/Airplanes/X_l/texture.l', 'texture/DetailMap')).toBe('..\\..\\..\\..\\texture\\DetailMap');
  });
});

describe('cfg parser', () => {
  const cfg = parseCfg(`; header comment
[VERSION]
major = 1

[FLTSIM.1]
title = "Second" // trailing
[fltsim.0]
title = "First; with semicolon" ; comment
model = ""
texture = "blue"
ui_type = A-1
[VARIATION]
base_container = "..\\Base"
`);
  it('reads sections case-insensitively and strips quotes and comments', () => {
    expect(cfg.get('Version', 'MAJOR')).toBe('1');
    expect(cfg.get('FLTSIM.0', 'title')).toBe('First; with semicolon');
    expect(cfg.get('variation', 'base_container')).toBe('..\\Base');
  });
  it('orders FLTSIM entries numerically', () => {
    const f = readFltSims(cfg);
    expect(f.map((x) => x.title)).toEqual(['First; with semicolon', 'Second']);
    expect(f[0].texture).toBe('blue');
    expect(f[0].model).toBe('');
  });
  it('reads texture.cfg fallbacks in order', () => {
    const t = parseCfg('[fltsim]\nfallback.2=..\\b\nfallback.1=..\\a\nfallback.10=..\\c\n');
    expect(readFallbacks(t)).toEqual(['..\\a', '..\\b', '..\\c']);
  });
});

describe('xml parser', () => {
  it('tolerates comments, CDATA, stray < and unbalanced tags', () => {
    const doc = parseXml(`<?xml version="1.0"?>
<!-- c --><Root a="1" b='two'><Code><![CDATA[(A:X) 1 < if{ }]]></Code><Expr>(L:x) 0 < if{</Expr><Br/><Open><Inner>t</Open></Root>`);
    const root = findAll(doc, 'root')[0];
    expect(attr(root, 'A')).toBe('1');
    expect(attr(root, 'b')).toBe('two');
    expect(findAll(doc, 'Code')[0].text).toContain('1 < if');
    expect(findAll(doc, 'Expr')[0].text).toContain('0 < if{');
    expect(findAll(doc, 'Inner')[0].text).toBe('t');
  });
  it('decodes entities', () => {
    const doc = parseXml('<a x="&lt;&amp;&#65;">&gt;&#x42;</a>');
    expect(doc.children[0].attrs.x).toBe('<&A');
    expect(doc.children[0].text).toBe('>B');
  });
});

describe('model XML', () => {
  it('finds LODs (highest detail first), merges, includes and anim defaults', () => {
    const info = parseModelXml(`<ModelInfo>
  <LODS><LOD minSize="1" ModelFile="a_LOD01.gltf"/><LOD minSize="20" ModelFile="a_LOD00.gltf"/></LODS>
  <MergeModel>..\\..\\Other\\Model\\eng.gltf</MergeModel>
  <MergeModel ModelFile="tips.gltf"/>
  <Behaviors>
    <IncludeBase RelativeFile="anims.xml"/>
    <Include ModelBehaviorFile="Asobo\\Generic.xml"/>
    <Component ID="x"><UseTemplate Name="T"><ANIM_NAME>Flap_L</ANIM_NAME><ANIM_DEFAULT>25</ANIM_DEFAULT></UseTemplate></Component>
    <Component ID="y"><UseTemplate Name="T"><ANIM_NAME>param</ANIM_NAME><ANIM_DEFAULT>#X#</ANIM_DEFAULT></UseTemplate></Component>
  </Behaviors>
</ModelInfo>`);
    expect(info.lods.map((l) => l.file)).toEqual(['a_LOD00.gltf', 'a_LOD01.gltf']);
    expect(info.merges).toEqual(['..\\..\\Other\\Model\\eng.gltf', 'tips.gltf']);
    expect(info.includes).toEqual(['anims.xml']);
    expect(info.animDefaults.get('flap_l')).toBe(25);
    expect(info.animDefaults.has('param')).toBe(false);
  });
  it('falls back to the XML base name when there are no LODs', () => {
    expect(parseModelXml('<ModelInfo/>', 'dir/Plane.xml').lods[0].file).toBe('Plane.gltf');
  });
});
