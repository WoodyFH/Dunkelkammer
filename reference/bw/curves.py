import sys, pdfvec as v
S = 1.6
def candidates(name, pg, minw=20):
    out, _, box, _ = v.page(name + ".pdf", pg)
    H = box[3]
    paths = [[((x - box[0]) * S, (H - y) * S) for x, y in o["p"]] for o in out]
    # Stücke, die aneinander anschließen, zu Linienzügen verbinden
    chains = []
    for p in paths:
        for c in chains:
            if abs(c[-1][0]-p[0][0]) < 0.6 and abs(c[-1][1]-p[0][1]) < 0.6:
                c.extend(p[1:]); break
        else: chains.append(list(p))
    res = []
    for c in chains:
        xs = [a for a, _ in c]; ys = [b for _, b in c]
        bent = sum(1 for i in range(1, len(c)) if abs(c[i][0]-c[i-1][0]) > 0.3 and abs(c[i][1]-c[i-1][1]) > 0.3)
        if bent >= 4 and max(xs)-min(xs) > minw: res.append(c)
    return res
if __name__ == "__main__":
    for spec in sys.argv[1:]:
        n, p = spec.split(":")
        print(spec, " ".join(f"[{i}]x{min(a for a,_ in c):.0f}-{max(a for a,_ in c):.0f} y{min(b for _,b in c):.0f}-{max(b for _,b in c):.0f} n{len(c)}" for i, c in enumerate(candidates(n, int(p)))))
