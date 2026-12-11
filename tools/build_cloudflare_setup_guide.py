"""Build the illustrated email setup guide from reviewed prose and local figures."""
import argparse
import json
from pathlib import Path
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE as RT

ROOT = Path(__file__).resolve().parents[1]
IMAGES = ROOT / 'docs/guides/cloudflare-setup-images'
NAME = 'Westminster-Chimes-and-Carillon-Bells-iPad-Cloudflare-Setup-Guide'
PRODUCT = 'Westminster Chimes and Carillon Bells'

def build(draft_path):
    draft = json.loads(Path(draft_path).read_text(encoding='utf-8-sig'))
    doc = Document()
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Inches(8.5), Inches(11)
    sec.top_margin = sec.bottom_margin = sec.left_margin = sec.right_margin = Inches(1)
    sec.different_first_page_header_footer = True
    for name in ['Normal', 'Body Text', 'List Number', 'List Bullet', 'Caption']:
        s = doc.styles[name]
        s.font.name = 'Times New Roman'
        s.font.size = Pt(12 if name != 'Caption' else 10.5)
        s.font.color.rgb = RGBColor(0, 0, 0)
        s.font.bold = False
        s.paragraph_format.line_spacing = 1.1
        s.paragraph_format.space_after = Pt(6)
    for name, size in [('Title', 24), ('Heading 1', 16), ('Heading 2', 13)]:
        s = doc.styles[name]
        s.font.name = 'Times New Roman'
        s.font.size = Pt(size)
        s.font.color.rgb = RGBColor(0, 0, 0)
        s.paragraph_format.keep_with_next = True
    doc.styles['Heading 1'].paragraph_format.space_after = Pt(12)
    # Prevent the default template's theme fonts and decorative title rule
    # from overriding the explicit, readable guide typography.
    for name in ['Normal', 'Body Text', 'List Number', 'List Bullet', 'Caption', 'Title', 'Heading 1', 'Heading 2']:
        element = doc.styles[name].element
        for border in element.xpath('./w:pPr/w:pBdr'):
            border.getparent().remove(border)
        for fonts in element.xpath('./w:rPr/w:rFonts'):
            for attr in list(fonts.attrib):
                if 'theme' in attr.lower(): del fonts.attrib[attr]
    code = doc.styles.add_style('Command', 1)
    code.font.name = 'Consolas'
    code.font.size = Pt(9)
    code.paragraph_format.space_after = Pt(8)
    code.paragraph_format.keep_together = True
    doc.core_properties.title = PRODUCT + ' - Email Setup and Changes'
    doc.core_properties.subject = 'Step-by-step iPad email instructions and Cloudflare installation appendix'
    doc.core_properties.author = ''
    doc.core_properties.last_modified_by = ''
    doc.core_properties.comments = ''
    header = sec.header.paragraphs[0]
    header.text = 'Email Setup and Changes'
    header.runs[0].font.size = Pt(9)
    footer = sec.footer.paragraphs[0]
    footer.alignment = 2
    footer.add_run('Page ')
    field = OxmlElement('w:fldSimple'); field.set(qn('w:instr'), 'PAGE')
    footer._p.append(field)
    figure_number = 0

    def p(text, style=None):
        return doc.add_paragraph(text, style)
    def link(label, url):
        para = doc.add_paragraph()
        hyperlink = OxmlElement('w:hyperlink')
        hyperlink.set(qn('r:id'), doc.part.relate_to(url, RT.HYPERLINK, is_external=True))
        run = OxmlElement('w:r')
        props = OxmlElement('w:rPr')
        style = OxmlElement('w:rStyle'); style.set(qn('w:val'), 'Hyperlink')
        props.append(style); run.append(props)
        text = OxmlElement('w:t'); text.text = label
        run.append(text); hyperlink.append(run); para._p.append(hyperlink)
    def page(title):
        doc.add_page_break()
        doc.add_heading(title, 1)
    def figure(file, caption, width=6.5):
        nonlocal figure_number
        figure_number += 1
        para = doc.add_paragraph()
        para.paragraph_format.keep_with_next = True
        para.add_run().add_picture(str(IMAGES / file), width=Inches(width))
        p(f'Figure {figure_number}. {caption}', 'Caption')
    def table(headers, rows):
        t = doc.add_table(rows=1, cols=len(headers))
        t.style = 'Light Shading Accent 1'
        for c, h in zip(t.rows[0].cells, headers): c.text = h
        repeat = OxmlElement('w:tblHeader'); t.rows[0]._tr.get_or_add_trPr().append(repeat)
        for row in rows:
            cells = t.add_row().cells
            for c, value in zip(cells, row): c.text = value
        for row in t.rows:
            prop = OxmlElement('w:cantSplit'); row._tr.get_or_add_trPr().append(prop)
            for cell in row.cells:
                for para in cell.paragraphs:
                    para.paragraph_format.space_after = Pt(3)
                    for run in para.runs:
                        run.font.size = Pt(11)
                        run.font.color.rgb = RGBColor(0, 0, 0)
    def steps(items):
        numbering = doc.part.numbering_part.element
        abstract = numbering.xpath('./w:abstractNum[w:lvl/w:pStyle[@w:val="ListNumber"]]')[0]
        abstract_id = abstract.get(qn('w:abstractNumId'))
        ids = [int(n.get(qn('w:numId'))) for n in numbering.xpath('./w:num')]
        num_id = max(ids, default=0) + 1
        num = OxmlElement('w:num'); num.set(qn('w:numId'), str(num_id))
        aid = OxmlElement('w:abstractNumId'); aid.set(qn('w:val'), abstract_id); num.append(aid)
        override = OxmlElement('w:lvlOverride'); override.set(qn('w:ilvl'), '0')
        start = OxmlElement('w:startOverride'); start.set(qn('w:val'), '1'); override.append(start)
        num.append(override); numbering.append(num)
        for text in items:
            para = p(text, 'List Number')
            prop = para._p.get_or_add_pPr()
            number = OxmlElement('w:numPr')
            level = OxmlElement('w:ilvl'); level.set(qn('w:val'), '0'); number.append(level)
            nid = OxmlElement('w:numId'); nid.set(qn('w:val'), str(num_id)); number.append(nid)
            prop.append(number)
    def add_fig(item):
        from PIL import Image
        with Image.open(IMAGES / item['file']) as bitmap:
            image_width, image_height = bitmap.size
        width = min(6.5, item.get('max_height', 4.7) * image_width / image_height)
        figure(item['file'], item['caption'], width)

    def commands(items):
        for command in items:
            label = p(command['purpose'])
            label.paragraph_format.keep_with_next = True
            p(command['text'], 'Command')

    def section(item, level=1):
        if level == 1:
            if item.get('new_page', True):
                doc.add_page_break()
            doc.add_heading(item['title'], 1)
        else:
            doc.add_heading(item['title'], level)
        for text in item.get('paragraphs', []):
            p(text)
        if item.get('table'):
            table(**item['table'])
        if item.get('figure_position') == 'before_steps':
            for exhibit in item.get('figures', []):
                add_fig(exhibit)
        if item.get('commands_position') == 'before_steps':
            commands(item.get('commands', []))
        if item.get('steps'):
            if item.get('step_heading'):
                doc.add_heading(item['step_heading'], 2)
            steps(item['steps'])
        for part in item.get('subsections', []):
            section(part, 2)
        if item.get('commands_position', 'after_steps') == 'after_steps':
            commands(item.get('commands', []))
        for text in item.get('notes', []):
            p(text)
        for entry in item.get('links', []):
            link(entry['label'], entry['url'])
        if item.get('figure_position', 'after_steps') == 'after_steps':
            for exhibit in item.get('figures', []):
                add_fig(exhibit)

    p('')
    title = p(PRODUCT, 'Title')
    title.paragraph_format.space_after = Pt(30)
    subtitle = p('Email Setup and Changes')
    subtitle.runs[0].font.size = Pt(20)
    subtitle.paragraph_format.space_after = Pt(18)
    p('A step-by-step guide for the iPad web edition')
    p('Cloudflare email service')
    p('')
    p('Last changed: ' + draft['changed'])
    p('Use the Email / reports tab to connect an iPad, update recipients, change the sending account, and check delivery. The installer appendix explains how the owner prepares a new Cloudflare service when one does not already exist.')
    p('Screenshots use fictional people and sample settings. No example address or masked sample key should be copied into a working installation.')
    doc.add_page_break()
    doc.add_paragraph('Table of contents', 'Title')
    contents = doc.add_paragraph()
    toc = OxmlElement('w:fldSimple')
    toc.set(qn('w:instr'), 'TOC \\o "1-1" \\h \\z \\u')
    contents._p.append(toc)
    for item in draft['sections']:
        section(item)
    destination = ROOT / 'docs/guides' / (NAME + '.docx')
    doc.save(destination)
    print(destination)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('draft', nargs='?', default=str(ROOT / 'tools/cloudflare-setup-content.json'))
    build(parser.parse_args().draft)
