"""Builds realistic test documents (python-docx / openpyxl / python-pptx / odfpy) into argv[1]."""
import os, sys
from docx import Document
from openpyxl import Workbook
from pptx import Presentation
from pptx.util import Inches
from odf.opendocument import OpenDocumentText, OpenDocumentSpreadsheet, OpenDocumentPresentation
from odf import text as odftext, table as odftable, draw, style

out = sys.argv[1]
os.makedirs(out, exist_ok=True)

d = Document()
d.add_heading('Contrat de prestation', level=1)
d.add_paragraph('Le prestataire s’engage à livrer l’audit de sécurité avant le 15 janvier 2027.')
d.add_heading('Tarifs', level=2)
d.add_paragraph('Forfait audit : 4 500 €', style='List Bullet')
d.add_paragraph('Option pentest & rapport : 1 200 €', style='List Bullet')
t = d.add_table(rows=2, cols=2)
t.cell(0, 0).text = 'Client'; t.cell(0, 1).text = 'ACME <SAS>'
t.cell(1, 0).text = 'Ville'; t.cell(1, 1).text = 'Lyon'
p = d.add_paragraph('Signature\tDate')
d.save(os.path.join(out, 'Contrat.docx'))

wb = Workbook()
ws = wb.active; ws.title = 'Budget 2027'
ws.append(['Poste', 'Montant', 'Payé'])
ws.append(['Loyer', 850, True])
ws.append(['Abonnement Raspberry & NAS', 12.5, False])
ws['E10'] = 'Note isolée'
ws2 = wb.create_sheet('Matériel')
ws2.append(['Appareil', 'Année'])
ws2.append(['Raspberry Pi 5', 2024])
wb.save(os.path.join(out, 'Budget.xlsx'))

pr = Presentation()
s1 = pr.slides.add_slide(pr.slide_layouts[1])
s1.shapes.title.text = 'Projet Cortex'
s1.placeholders[1].text = 'Second cerveau local\nRecherche par le sens'
s1.notes_slide.notes_text_frame.text = 'Parler de la démo du 3 décembre'
s2 = pr.slides.add_slide(pr.slide_layouts[1])
s2.shapes.title.text = 'Feuille de route'
s2.placeholders[1].text = 'Connecter OneDrive et Google Drive'
pr.save(os.path.join(out, 'Présentation.pptx'))

od = OpenDocumentText()
h = odftext.H(outlinelevel=1, text='Compte rendu réunion'); od.text.addElement(h)
od.text.addElement(odftext.P(text='Décision : migrer les sauvegardes vers restic.'))
od.save(os.path.join(out, 'Réunion.odt'))

os_ = OpenDocumentSpreadsheet()
tb = odftable.Table(name='Stock')
for row in [['Article', 'Qté'], ['Câble USB-C', '4']]:
    tr = odftable.TableRow()
    for v in row:
        tc = odftable.TableCell(); tc.addElement(odftext.P(text=v)); tr.addElement(tc)
    tr.addElement(odftable.TableCell(numbercolumnsrepeated=1000))
    tb.addElement(tr)
os_.spreadsheet.addElement(tb)
os_.save(os.path.join(out, 'Stock.ods'))

op = OpenDocumentPresentation()
ps = style.Style(name='pm', family='presentation')
op.automaticstyles.addElement(style.PageLayout(name='pl'))
mp = style.MasterPage(name='Default', pagelayoutname='pl'); op.masterstyles.addElement(mp)
page = draw.Page(masterpagename=mp)
fr = draw.Frame(width='20cm', height='3cm', x='1cm', y='1cm'); tbx = draw.TextBox(); tbx.addElement(odftext.P(text='Diapo LibreOffice : bilan annuel')); fr.addElement(tbx); page.addElement(fr)
op.presentation.addElement(page)
op.save(os.path.join(out, 'Bilan.odp'))

open(os.path.join(out, 'utf8.txt'), 'w', encoding='utf-8').write('Liste de courses : œufs, crème brûlée')
open(os.path.join(out, 'utf16.txt'), 'w', encoding='utf-16').write('Mot de passe wifi à changer')
open(os.path.join(out, 'ansi.txt'), 'wb').write('Réunion à Montréal'.encode('cp1252'))
open(os.path.join(out, 'contacts.csv'), 'w', encoding='utf-8').write('nom;ville\nMarie;Nantes\n')
open(os.path.join(out, 'cassé.docx'), 'wb').write(b'pas un zip du tout')
print('ok', sorted(os.listdir(out)))
