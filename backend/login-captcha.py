import sys
from captcha.image import ImageCaptcha

digits = sys.stdin.read(6)
if len(digits) != 5 or any(c not in "23456789" for c in digits):
    raise ValueError("Invalid challenge")
sys.stdout.buffer.write(ImageCaptcha(width=156, height=56).generate(digits).read())
