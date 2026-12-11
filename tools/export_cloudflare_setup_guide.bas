REM LibreOffice Basic source for an explicitly requested guide rebuild.
REM Run in a private, isolated LibreOffice authoring profile.
REM GUIDE_PROJECT_ROOT must name the local folder containing docs and tools.
REM This macro updates the editable guide and overwrites its companion PDF.
Sub Main
    On Error GoTo Failed
    Dim projectRoot As String, guideName As String
    Dim guideDocx As String, guidePdf As String
    Dim document As Object, indexes As Object, contents As Object
    Dim finder As Object, anchor As Object, position As Object
    Dim fileAccess As Object, loaded As Boolean, i As Integer, pass As Integer
    Dim arguments(2) As New com.sun.star.beans.PropertyValue
    Dim exportProperties(1) As New com.sun.star.beans.PropertyValue

    projectRoot = Trim(Environ("GUIDE_PROJECT_ROOT"))
    If Len(projectRoot) = 0 Then
        MsgBox "Set GUIDE_PROJECT_ROOT to the project folder before starting LibreOffice.", 16, "Guide export"
        Exit Sub
    End If
    guideName = "Westminster-Chimes-and-Carillon-Bells-iPad-Cloudflare-Setup-Guide"
    guideDocx = ConvertToURL(projectRoot & "/docs/guides/" & guideName & ".docx")
    guidePdf = ConvertToURL(projectRoot & "/docs/pdf/" & guideName & ".pdf")
    fileAccess = CreateUnoService("com.sun.star.ucb.SimpleFileAccess")
    If Not fileAccess.exists(guideDocx) Then
        MsgBox "The editable guide was not found under the supplied project folder. Build it before exporting.", 16, "Guide export"
        Exit Sub
    End If

    arguments(0).Name = "Hidden": arguments(0).Value = True
    arguments(1).Name = "ReadOnly": arguments(1).Value = False
    arguments(2).Name = "MacroExecutionMode": arguments(2).Value = 0
    document = StarDesktop.loadComponentFromURL(guideDocx, "_blank", 0, arguments())
    loaded = True
    indexes = document.getDocumentIndexes()
    If indexes.getCount() = 0 Then
        finder = document.createSearchDescriptor()
        finder.SearchString = "Table of contents"
        anchor = document.findFirst(finder)
        If IsNull(anchor) Then Error 1001
        position = document.Text.createTextCursorByRange(anchor.End)
        position.gotoNextParagraph(False)
        contents = document.createInstance("com.sun.star.text.ContentIndex")
        contents.CreateFromOutline = True
        contents.Level = 1
        contents.Title = ""
        document.Text.insertTextContent(position, contents, False)
        indexes = document.getDocumentIndexes()
    End If
    For pass = 1 To 2
        document.getTextFields().refresh()
        For i = 0 To indexes.getCount() - 1
            indexes.getByIndex(i).update()
        Next i
        document.getTextFields().refresh()
    Next pass
    document.store()
    exportProperties(0).Name = "FilterName": exportProperties(0).Value = "writer_pdf_Export"
    exportProperties(1).Name = "Overwrite": exportProperties(1).Value = True
    document.storeToURL(guidePdf, exportProperties())
    document.close(True)
    loaded = False
    MsgBox "The guide was saved with updated contents and its PDF was exported. Inspect both files before delivery.", 64, "Guide export"
    Exit Sub

Failed:
    MsgBox "Guide export failed (error " & Err & "). Review the authoring session before trying again.", 16, "Guide export"
    On Error Resume Next
    If loaded Then document.close(True)
End Sub
