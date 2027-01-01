import json, tempfile, unittest
from pathlib import Path
import render_original as r

def fixture():
    return {"schemaVersion":"zayn-original-editorial-1.0","series":[{"series":"Example","episodes":[{"slug":"example","date":"2030-01-01","titles":{"en":"Example"},"madeForKids":True,"scenes":[{"number":i,"narration":{"en":f"Here is sample sentence {i}."}} for i in range(1,9)]}]}]}

class TestEditorial(unittest.TestCase):
    def read(self,data):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)/"editorial.json";p.write_text(json.dumps(data))
            return r.editorial(p)
    def test_one_episode_without_teaser(self):
        es=self.read(fixture())
        self.assertEqual(list(es),["example"])
        self.assertEqual(len(es["example"]["scenes"]),8)
        self.assertEqual(es["example"]["teaser"],"")
    def test_duplicate_slug_rejected(self):
        f=fixture();ep=f["series"][0]["episodes"];ep.append(ep[0])
        with self.assertRaises(r.Invalid):self.read(f)
    def test_child_directed_classification(self):
        f=fixture();f["series"][0]["episodes"][0]["madeForKids"]=False
        with self.assertRaises(r.Invalid):self.read(f)
    def test_scene_order_rejected(self):
        f=fixture();f["series"][0]["episodes"][0]["scenes"][0]["number"]=2
        with self.assertRaises(r.Invalid):self.read(f)
    def test_plan_never_confirms_rights(self):
        manifest=r.plan(self.read(fixture())["example"])
        self.assertIs(manifest["audio"]["paidCommercialLicenseConfirmed"],False)
        self.assertIs(manifest["audio"]["exactTranscriptConfirmed"],False)
        self.assertIs(manifest["art"]["originalArtConfirmed"],False)
        self.assertEqual(manifest["releaseStatus"],"private-review-only")
    def test_path_traversal_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)/"inputs";root.mkdir()
            (root.parent/"outside.txt").write_text("outside")
            with self.assertRaises(r.Invalid):r.contained(root,"../outside.txt")
if __name__=='__main__':unittest.main()
