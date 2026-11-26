from .drawings import extract
from .exports import sample_pdf
from .geometry import clean
from .planning import clean_inputs, digest

def create_sample(raw,preview):
    raw.write_bytes(sample_pdf())
    result=extract(raw,"pdf",1,preview)
    wx,hy=result["width"]/595.2756,result["height"]/841.8898
    xy=lambda x,y:[round(x*wx,3),round((841.8898-y)*hy,3)]
    def box(k,label,x,y,w,h,**info):
        a,b=xy(x,y+h)
        return dict(id=k+"-1",kind=k,label=label,x=a,y=b,w=round(w*wx,3),d=round(h*hy,3),
                    confirmed=True,locked=True,**info)
    boundary=[xy(55,715),xy(535,715),xy(535,415),xy(55,415)]
    geometry=clean({"boundary":boundary,"axes":{
        "x":{"a":boundary[0],"b":boundary[1],"mm":9600,"method":"サンプル図面内法"},
        "y":{"a":boundary[0],"b":boundary[3],"mm":6000,"method":"サンプル図面内法"}},
        "elements":[box("column","既存柱",289,677,20,20),
                    box("door","搬入口・開閉域",72,415,71,61,entrance=True,swing="内開き"),
                    box("water","給水点",78,666,6,6),box("drain","排水点",80,644,6,6),
                    box("power","分電盤",440,667,6,6,voltage=200,phase="single",amps=20),
                    box("exhaust","排気点",439,641,6,6)],
        "dimension_confirmed":True,"confirmed":True,"error_mm":8},result["width"],result["height"])
    profiles=clean_inputs({"address":"東京都三鷹市下連雀（架空店舗）","district":"三鷹市",
                           "target_date":"2027-03-01","business":"bread","budget":3500000,"equipment_budget":3000000,
                           "aisle":820,"hours":10,"workers":3,"ceiling":2680,"contingency":10,"packaging":True,
                           "costs":{"electrical":{"min":100000,"max":220000,"basis":"サンプルの想定工事費"},
                                    "water":{"min":90000,"max":220000,"basis":"サンプルの想定工事費"}},
                           "products":[{"name":"カンパーニュ","qty":96,"grams":330,"per_tray":6,"bake":28,
                                        "proof":54,"cool":40,"tray":"600×400","deadline":"10:00"},
                                       {"name":"全粒粉ロール","qty":144,"grams":70,"per_tray":12,"bake":16,
                                        "proof":44,"cool":32,"tray":"600×400","deadline":"13:00"}]},True)
    return profiles,geometry,result
