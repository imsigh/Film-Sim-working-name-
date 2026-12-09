import re, io, functools
# Windows defaults to cp1252 and CRLF; the sources are UTF-8 with LF.
open=functools.partial(io.open,encoding='utf-8',newline='\n')
h=open('template_head.html').read()
def rep(a,b):
    global h
    assert h.count(a)==1, a
    h=h.replace(a,b)
rep('''<meta name="claude:search" content="Monochrome Process Simulator is a black and white film emulator that physically models stock, developer chemistry, lens and print. Pick a film, a developer, dilution, temperature, time and agitation, then see the negative or the print with its characteristic curve and spectral response.''',
    '''<meta name="claude:search" content="Monochrome Process Simulator is a black and white film emulator that simulates the process itself: photons forming latent image on silver halide crystals, then developer chemistry reacting and diffusing in the emulsion. Pick a film, a developer formula, dilution, temperature, time and agitation, then see the negative or the print with its characteristic curve, spectral response and bath activity.''')
rep(".sensi{flex:none;display:grid;grid-template-columns:1fr 1.25fr 210px;",".sensi{flex:none;display:grid;grid-template-columns:1fr 1.3fr 1fr 232px;")
rep(".plot canvas{width:100%;height:150px;display:block}",".plot canvas{width:100%;height:172px;display:block}")
rep(".note{font-size:12px;",".mono{font:400 10.5px/1.5 var(--mono);color:var(--muted);margin:0}\n.note{font-size:12px;")
rep("@media (max-width:900px){","@media (max-width:1250px){ .sensi{grid-template-columns:1fr 1fr} .plot{border-bottom:1px solid var(--line)} }\n@media (max-width:900px){")
i=h.index('<div class="sensi">'); j=h.index('</section>',i)
h=h[:i]+'''<div class="sensi">
      <div class="plot">
        <h2>Spectral response</h2>
        <canvas id="pSpec"></canvas>
        <div class="key"><span class="k1">film</span><span class="k2 dash">filter</span><span class="k2">film × filter</span></div>
      </div>
      <div class="plot">
        <h2>Characteristic curve · density vs log H</h2>
        <canvas id="pCurve"></canvas>
        <div class="key"><span class="k2">this development</span><span class="k3">normal (N)</span><span class="k1">zones as exposed</span></div>
      </div>
      <div class="plot">
        <h2>Developer activity in the emulsion</h2>
        <canvas id="pBath"></canvas>
        <div class="key"><span class="k1">shadow, Zone III</span><span class="k2">highlight, Zone VIII</span></div>
      </div>
      <div class="read">
        <h2>Emergent sensitometry</h2>
        <dl>
          <dt>Average gradient Ḡ</dt><dd id="rG"></dd>
          <dt>Time for normal Ḡ</dt><dd id="rN"></dd>
          <dt>Speed reached</dt><dd id="rS"></dd>
          <dt>Fog</dt><dd id="rFog"></dd>
          <dt>RMS granularity</dt><dd id="rR"></dd>
          <dt>Reciprocity loss</dt><dd id="rRec"></dd>
          <dt>Filter factor</dt><dd id="rF"></dd>
        </dl>
        <h2 style="margin-top:10px">In a Zone VIII highlight</h2>
        <dl>
          <dt>pH, start → end</dt><dd id="rPH"></dd>
          <dt>Developer left</dt><dd id="rDev"></dd>
          <dt>Bromide built up</dt><dd id="rBr"></dd>
        </dl>
      </div>
    </div>
  '''+h[j:]
rep('''<p class="note" id="stockNote"></p>''','''<div class="row"><label for="shut">Shutter</label><input type="range" id="shut" min="-10" max="8" step="1"><output id="shutO"></output></div>
      <p class="note" id="stockNote"></p>
      <p class="mono" id="stockD"></p>''')
rep('''<div class="row"><label for="agit">Agitation</label><select id="agit"></select></div>''','''<div class="row"><label for="agit">Agitation</label><select id="agit"></select></div>
      <div class="row"><label for="vol">Tank</label><select id="vol"></select></div>''')
rep('''<p class="note" id="devNote"></p>''','''<p class="note" id="devNote"></p>
      <p class="mono" id="devF"></p>''')
i=h.index('<details>'); j=h.index('</details>')
h=h[:i]+'''<details>
      <summary>What is simulated</summary>
      <ul>
        <li>Light: the RGB photo is expanded to a coarse spectrum, filtered, and weighted by the stock's spectral sensitivity. The lens adds falloff, flare, aberration glow, field softness, lateral colour and distortion before the film.</li>
        <li>Exposure: each stock is a population of silver halide crystals with a size distribution and a spread of sensitivity. Photons arrive as a Poisson process in proportion to crystal area. A crystal holds a latent image once enough silver atoms have formed on it. Speed, toe and scale come out of that; only one constant per stock is fitted, to its ISO.</li>
        <li>Reciprocity: a lone silver atom decays unless the next photon arrives in time, so long exposures lose shadows first.</li>
        <li>Development: every developer is its formula. Agent activity follows ionisation with pH, adsorption on the crystal, superadditive regeneration, and bromide restraint. Each mole of silver reduced uses developer and releases bromide and acid into the emulsion. A stagnant layer grows between agitations and throttles exchange with the tank. This runs as a time-stepped simulation across the image, so compensation, edge effects and exhaustion are results, not settings.</li>
        <li>Silver: density is the developed crystals' covering area. Grain is the statistics of how many developed crystals a pixel sees, so it coarsens as you zoom in. Sulfite and chloride etch the smallest latent specks and compact the silver. Without sulfite, oxidised catechol stains.</li>
        <li>Print: a paper curve with ISO range set by grade, exposed so the metered mid grey prints at 18% reflectance.</li>
      </ul>
      <p>Bath formulas are the published ones where they are published and approximations where they are proprietary. Rate constants are fitted so that Tri-X lands near published times; emulsion constants are set from published granularity, maximum density and plausible coating weights. Use it to understand behaviour. Use the datasheet for your film.</p>
    </details>
  '''.replace('<details>','<details>',1)+h[j+len('</details>'):]
model=open('model.js').read().split('if(typeof module')[0]
app=open('app.js').read().replace('//@@DATA@@',open('parts_data.js').read()).replace('//@@SCENES@@',open('parts_scenes.js').read())
open('index.html','w').write(h+'<script>\n"use strict";\n'+model+'\n'+app+'</script>\n</body>\n</html>\n')
