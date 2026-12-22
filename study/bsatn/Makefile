all: spec.html spec.pdf

%.html: %.tex
	cat katex-header.html >$@
	katex -i $< >>$@

%.pdf: %.html
	wkhtmltopdf $< $@