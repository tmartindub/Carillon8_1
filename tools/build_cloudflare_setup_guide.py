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
    doc.core_properties.title = PRODUCT + ' — Cloudflare Email Setup Guide'
    doc.core_properties.subject = 'Illustrated setup and everyday operation for the iPad web app'
    doc.core_properties.author = ''
    doc.core_properties.last_modified_by = ''
    doc.core_properties.comments = ''
    header = sec.header.paragraphs[0]
    header.text = 'Cloudflare Email Setup Guide'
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
    def section(section):
        page(section['title'])
        for text in section.get('paragraphs', []): p(text)
        if 'table' in section: table(**section['table'])
        if section.get('steps'):
            doc.add_heading('Follow these steps', 2)
            steps(section['steps'])
        for command in section.get('commands', []):
            pp = p(command['purpose']); pp.paragraph_format.keep_with_next = True
            p(command['text'], 'Command')
        for text in section.get('notes', []): p(text)

    p('')
    p('')
    title = p(PRODUCT, 'Title')
    title.paragraph_format.space_after = Pt(30)
    sub = p('Cloudflare Email Setup Guide')
    sub.runs[0].font.size = Pt(20)
    sub.paragraph_format.space_after = Pt(18)
    p('iPad web edition')
    p('An illustrated guide to setting up automatic reports and alerts')
    p('')
    p('')
    p('Last changed: December 10, 2026')
    p('This guide covers connecting an iPad to an existing email service, creating a service for the first time, and keeping it working with minimal routine attention.')

    doc.add_page_break()
    doc.add_paragraph('Table of contents', 'Title')
    toc = doc.add_paragraph()
    field = OxmlElement('w:fldSimple')
    field.set(qn('w:instr'), 'TOC \\o "1-1" \\h \\z \\u')
    toc._p.append(field)

    page('Start here')
    p(f'{PRODUCT} can send its morning report and system alerts automatically while the app is running on the iPad. Cloudflare provides a small online service that passes those messages to the chosen Gmail account. After the initial connection has been saved, everyday changes are made on the app’s Email / reports screen.')
    p('Begin with the route that matches your situation. If email is already working, there is no need to recreate the service or repeat the installation commands.')
    table(['Your situation', 'Where to begin'], [
        ['You are connecting another iPad to a working service.', 'Read How email works, then go to Connect the iPad and confirm one real test. Obtain the existing service address and private access key from its owner.'],
        ['You are setting up the first email service.', 'Read the guide in order. The first-time installation is completed on a computer, followed by a connection check on the iPad.'],
        ['Email is working and you want to change recipients.', 'Go to Everyday email settings. Recipient changes are saved in the app without a separate Cloudflare approval.'],
        ['A report or alert has not arrived.', 'Go to Reading delivery results and If a setup check fails before sending another copy.']])
    p('Screenshots of the app use fictional recipients and sample records. Cloudflare screenshots show the real dashboard with private account details excluded. Illustrations explain the service; they are not screenshots of controls you must find.')
    p('The guide describes the current installed email system. A new iPad needs its connection entered once; installing the web app does not automatically create a Cloudflare service or recover its private key.')

    page('How email works')
    p('The iPad prepares the report or alert, then sends it through an encrypted internet connection to the online service. Cloudflare calls this small running service a Worker. In this guide, gateway means that same service, which accepts the app’s request and passes the message to Gmail.')
    figure('05-email-flow.png', 'Illustration of the email delivery path. The iPad prepares each message while the app is running.')
    p('Gmail then delivers the message to the addresses entered in the app. Reports appear as formatted email text, with a plain-text alternative for readers that need it. They are not sent as report attachments, and the local Mail app does not need to open.')
    p('Cloudflare’s management sign-in is used when an installer publishes or maintains the service. Routine sending uses the values already stored in the service, so it does not depend on keeping the installer signed in to the dashboard. There is no daily management sign-in for the operator.')
    p('The scheduled morning report is initiated by the iPad rather than a Cloudflare clock. Keep the app visible, the iPad awake, and its internet connection available at the intended sending time. Cloudflare does not have direct access to the iPad’s current song schedule or log.')

    page('Everyday email settings')
    p('Once the connection has been prepared, the Email / reports screen is the place to choose who receives messages and when the morning report is due. Save after making a change so that the app keeps it for the current song database.')
    figure('01-email-normal.png', 'Actual app screen with fictional example recipients. Most operators use only these everyday controls.')
    p('Alert recipients receive system alerts, including silence-start and silence-end notices. Morning report recipients receive the scheduled report. Enter complete addresses, separating several addresses with commas or semicolons. The morning report time uses the iPad’s local time; a blank time disables the scheduled morning report.')
    p('Changing recipients does not require an installer to approve them in Cloudflare with the normal service setup described in this guide. Confirm addresses carefully, because reports and alerts are sent to the addresses saved here.')

    # The technical chapters introduce installation tools before using them.
    for i, part in enumerate(draft['sections']):
        section(part)
        if i == 1:
            link('Open the official Node.js download page', 'https://nodejs.org/en/download')
            link('Open the official pnpm installation instructions', 'https://pnpm.io/installation')
            doc.add_page_break()
            doc.add_heading('Find the service on Cloudflare', 2)
            p('The account home provides the starting point for finding a Worker. This overview shows where Compute appears in the left navigation and where an existing Worker may appear as a shortcut. Read the steps below for the exact route, rather than relying on the small labels in the overview.')
            figure('cloudflare-home.jpg', 'Actual Cloudflare account home, shown for orientation. Private account details are excluded.')
            steps(['Open the Cloudflare dashboard and sign in to the account that owns the service.', 'Choose Compute in the left navigation, then choose Workers & Pages.', 'Select the service name supplied with the installation. The technical service name may differ between installations.', 'Open Settings to find Runtime variables and secrets. After a first deployment, this is where the installer can maintain the two private values.'])
            p('A new account will not list the gateway until the prepared package has been deployed. Continue with the first-time installation chapters to create it. If email already works, use the existing service instead of creating a replacement.')
        if i == 3:
            link('Open Google App passwords for the signed-in sending account', 'https://myaccount.google.com/apppasswords')
            link('Read Google’s app-password instructions if the option is unavailable', 'https://support.google.com/accounts/answer/185833')
            doc.add_page_break()
            doc.add_heading('Keep the two private values separate', 2)
            p('The diagram below shows why setup uses two different private values. One protects access from the iPad to the gateway, while the other authorizes the gateway to use the Gmail sending account.')
            figure('06-credential-locations.png', 'Illustration of the two private values and where each belongs. The Gmail app password is never entered into the iPad gateway-key field.')
            p('A Google app password contains 16 characters, sometimes displayed with grouping spaces. The gateway access key is a different value and must contain at least 32 characters. A valid Google app password therefore cannot be used as the gateway access key.')
        if i == 6:
            figure('cloudflare-add-secret.jpg', 'Actual Cloudflare Add environment variable form, shown blank with Secret selected. Keep Production selected and save only the intended secret name and private value.')
        if i == 5:
            link('Open the Cloudflare account dashboard', 'https://dash.cloudflare.com/')
        if i == 8:
            doc.add_page_break()
            doc.add_heading('Check the iPad connection fields', 2)
            p('Use the left side of Installer settings for the live gateway connection. The imported Gmail settings on the right are reference information and do not replace the two Cloudflare secrets.')
            figure('03-installer-settings.png', 'Actual app Installer settings with a fictional gateway address and masked, nonfunctional sample key. Imported SMTP information is reference information; the live Gmail app password remains in Cloudflare.')
            p('Enter the base HTTPS gateway address without adding /send or /health. Paste the matching gateway access key, then return to the normal recipients and select Save. A Gmail app password cannot be substituted for this key.')
            p('After saving, leave Installer settings closed for everyday use. If the app still reports that setup is required, compare the address and key with the private installation record before attempting another test.')

    page('Choose the test recipient')
    p('A normal test message and a test morning report use different recipient choices. Before approving a test, read the destination shown in the app’s confirmation. This prevents a saved advanced test address from being mistaken for the ordinary alert list.')
    figure('02-email-more-options.png', 'Actual app More email options with fictional test details. These extra controls are optional for everyday operation.')
    table(['Test control', 'Destination used'], [
        ['Send test message', 'The optional Test recipient field takes priority. If it is blank, the app uses Alert recipients; if those are blank too, it uses Morning report recipients. All addresses in the selected field are included.'],
        ['Send test morning report', 'The addresses saved under Morning report recipients.']])
    p('The app saves the current form before asking for confirmation. Approve one test only after checking the displayed addresses, then wait for its delivery result. Receiving a normal test confirms the basic sending path; a test morning report also lets you check the report’s formatted text.')

    page('Reading delivery results')
    p('The recent delivery list identifies each message separately, including the morning report and the beginning and end of a silence period. Use its message label and time to match a received email with the event that created it.')
    figure('04-recent-delivery.png', 'Actual app with sample messages created to illustrate delivery results. These entries do not represent real email deliveries.')
    table(['Result or situation', 'What to do'], [
        ['Accepted by Gmail', 'Gmail accepted the message for delivery. If it is missing, check the destination, junk folder, filtering rules and conversation grouping. Acceptance does not prove that it reached the inbox.'],
        ['Pending or offline', 'Leave the app visible and restore its internet connection. The message is saved on the iPad while it waits.'],
        ['Waiting to retry', 'Allow the existing saved message to retry. Creating repeated new tests makes it harder to identify the original attempt.'],
        ['Uncertain', 'Check the sending account’s Sent Mail and the receiving mailbox before deciding whether to send another copy. Automatic resending is avoided when acceptance cannot be established.'],
        ['The expected event has no log or delivery entry', 'Check the app’s schedule, silence period and email settings first. A missing event entry does not show that Gmail or Cloudflare is holding a message.']])
    p('For a failed message, read its nonsecret error text and correct the cause before trying again. Messages still waiting after seven days expire; review whether a fresh report is appropriate rather than expecting an expired entry to send automatically.')

    page('Connect another iPad')
    p('A second iPad can use the same existing service when its owner authorizes that use. It needs the service’s base address and matching gateway access key, entered in its own Installer settings. Creating another Cloudflare account or another Gmail app password is not normally necessary.')
    steps([
        'Open the supplied app website on the new iPad and complete the app’s ordinary song and schedule setup.',
        'Open Email / reports, expand Installer settings, and enter the existing gateway address and access key supplied privately by the service owner.',
        'Set the recipients, morning time and Enable email option for the song database currently open, then select Save.',
        'Send one confirmed test to an authorized recipient and check its arrival before relying on automatic reports.'
    ])
    p('The saved gateway connection is shared across song databases within that browser installation. Recipients, the morning time and the Enable email setting belong to the individual database, so check them when opening a different database.')
    p('Clearing website data, using a different browser installation or replacing the iPad can remove its saved connection. Keep the private connection record with the service owner so it can be entered again. Copying a song database alone is not a substitute for checking the new iPad’s connection.')
    p('Several iPads using one sender share the gateway’s sending limits and Gmail’s account limits. A small local installation is different from a worldwide public service; do not distribute a shared private gateway key inside a public app package or guide.')

    page('Occasional maintenance')
    p('Routine operation should require little attention once a test has succeeded. Keep the service owner’s private record available, and make changes only when an account value, connection key or sending requirement actually changes.')
    table(['Change', 'Where it is made'], [
        ['A recipient or morning time changes.', 'Update Email / reports on the iPad and select Save.'],
        ['The Gmail app password is revoked or replaced.', 'Update SMTP_PASSWORD in the existing Cloudflare Worker. The iPad’s gateway key stays the same. Google revokes app passwords when the Google account password changes.'],
        ['The gateway access key must be replaced.', 'Update GATEWAY_KEY in Cloudflare and the saved gateway key on every authorized iPad together.'],
        ['The installer’s Cloudflare sign-in expires.', 'Use the standard Wrangler login flow during maintenance. This is separate from routine sending.'],
        ['The gateway address or approved app website changes.', 'Ask the maintainer to prepare and validate the correct package and connection. The approved website is checked in both configuration and code.']])
    p('Cloudflare cannot display the value of a stored secret for recovery. If a private value has been lost, the owner must replace it rather than expect to reveal it on the dashboard. Record replacement values securely and exclude them from support screenshots.')
    p('Before changing a service address, review any pending messages. Saved messages keep their original destination details so that an unrelated replacement service does not silently receive older queued reports.')

    page('Words used in this guide')
    p('These terms describe the small number of components involved in sending a message. They are included here for reference when a dashboard or error message uses a technical name.')
    table(['Term', 'Meaning'], [
        ['Gateway', 'The online service that accepts requests from the app and passes messages to Gmail.'],
        ['Worker', 'Cloudflare’s name for the running gateway program.'],
        ['Gateway address', 'The base HTTPS website address of that Worker, without /send or /health.'],
        ['Gateway access key', 'The private value shared by the authorized iPad and the gateway. Its configuration name is GATEWAY_KEY.'],
        ['Gmail app password', 'A special Google-created password used by the gateway to send mail. Its secret name is SMTP_PASSWORD.'],
        ['SMTP', 'The mail-delivery connection used between the gateway and Gmail.'],
        ['Secret', 'A private value stored by Cloudflare rather than published as ordinary configuration text.'],
        ['Wrangler', 'The installation tool used on a computer to publish and maintain a Cloudflare Worker.'],
        ['Durable Object', 'The private record store used to remember delivery attempts and help avoid duplicate messages.'],
        ['Origin', 'The HTTPS scheme and website name identifying the approved app website.'],
        ['Deployment', 'Publishing the prepared program and configuration to Cloudflare.']])

    page('Keep a private installation record')
    p('The service owner should keep the following information in a password manager or another approved secure record. This guide intentionally contains no live account details or credentials, and it should remain safe to share as an instruction manual.')
    table(['Information to retain privately', 'Why it is needed'], [
        ['Cloudflare owner account and service name', 'Find the correct Worker during occasional maintenance.'],
        ['Gateway base HTTPS address', 'Connect a replacement or additional authorized iPad.'],
        ['Gateway access key', 'Match the iPad connection to GATEWAY_KEY in the service.'],
        ['Gmail sending account and app-password record', 'Identify the sender and replace its SMTP_PASSWORD when necessary.'],
        ['Approved app website and supplied package', 'Maintain a package whose website checks match the app.'],
        ['Date and destination of a successful test', 'Know when the installation was last confirmed in a receiving mailbox.']])
    p('After setup, confirm that a real test was received, that the normal recipient lists are correct, and that the morning report time is saved. Keep the iPad awake, visible and connected when reports and silence notices are expected.')
    doc.add_heading('Updating this guide’s contents page', 2)
    p('The editable copy contains a real table of contents based on its chapter headings. After editing in LibreOffice, right-click the contents page and choose Update Table of Contents or Update Index. Save the document, then export a fresh PDF so that its page numbers agree with the edited copy.')

    destination = ROOT / 'docs/guides' / (NAME + '.docx')
    doc.save(destination)
    print(destination)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('draft', help='Path to the reviewed guide prose JSON')
    build(parser.parse_args().draft)
