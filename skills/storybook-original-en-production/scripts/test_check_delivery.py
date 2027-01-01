import unittest
from check_delivery import parse_srt,canon

class TestCaptions(unittest.TestCase):
    def test_valid(self):
        src="1\n00:00:00,100 --> 00:00:01,900\nHello, friend!\n\n2\n00:00:02,000 --> 00:00:03,200\nLet's look.\n"
        self.assertEqual([x[2] for x in parse_srt(src)],["Hello, friend!", "Let's look."])
    def test_overlap(self):
        with self.assertRaises(ValueError):
            parse_srt("1\n00:00:00,100 --> 00:00:02,000\nA\n\n2\n00:00:01,000 --> 00:00:03,000\nB")
    def test_reversed(self):
        with self.assertRaises(ValueError):
            parse_srt("1\n00:00:02,000 --> 00:00:01,000\nA")
    def test_bad_number(self):
        with self.assertRaises(ValueError):
            parse_srt("3\n00:00:00,000 --> 00:00:01,000\nA")
    def test_canonical(self):
        self.assertEqual(canon("“Hello”  it’s\nme"),canon('"Hello" it\'s me'))
        self.assertNotEqual(canon("Hello, friend!"),canon("Hello friend!"))

if __name__=="__main__":unittest.main()
