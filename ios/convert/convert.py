"""Turns the two networks into Core ML models for the iPhone app.

    uv run python convert.py            writes ../Wander/Models/{Spots,Things}.mlpackage and Things.json

Spots:  XFeat (verlab/accelerated_features, Apache 2.0), the network the builder also uses, for knowing where the phone is.
Things: D-FINE medium trained on Objects365 (Peterande/D-FINE, Apache 2.0), for naming what is ahead.
"""

import json
import sys
import time
from pathlib import Path

import coremltools as ct
import numpy as np
import torch
import torch.nn as nn

from coremltools.converters.mil import Builder as mb
from coremltools.converters.mil.frontend.torch.ops import _get_inputs
from coremltools.converters.mil.mil import types
from coremltools.converters.mil.frontend.torch.torch_op_registry import register_torch_op

HERE = Path(__file__).parent
BUILDER = HERE.parent.parent / "builder"
OUT = HERE.parent / "Wander" / "Models"
sys.path.insert(0, str(BUILDER))
W, H = 480, 640


@register_torch_op(override=True)
def outer(context, node):
    """PyTorch multiplies whole numbers by decimals here; Core ML wants both decimal."""
    x, y = (v if types.is_float(v.dtype) else mb.cast(x=v, dtype="fp32") for v in _get_inputs(context, node, expected=2))
    context.add(mb.matmul(x=mb.reshape(x=x, shape=[-1, 1]), y=mb.reshape(x=y, shape=[1, -1]), name=node.name))


def spots():
    from wander_builder.features import network

    class Upright(nn.Module):
        """The scaling by 255 keeps half-precision numbers from overflowing; the network evens out brightness itself."""

        def __init__(self):
            super().__init__()
            self.net = network()

        def forward(self, x):
            return self.net(x)

    net = Upright().eval()
    x = torch.rand(1, 1, H, W)
    model = ct.convert(
        torch.jit.trace(net, x, check_trace=False),
        inputs=[ct.ImageType("picture", x.shape, scale=1 / 255, color_layout=ct.colorlayout.GRAYSCALE)],
        outputs=[ct.TensorType("prints", dtype=np.float32), ct.TensorType("peaks", dtype=np.float32), ct.TensorType("sure", dtype=np.float32)],
        minimum_deployment_target=ct.target.iOS18,
        compute_precision=ct.precision.FLOAT16,
    )
    model.short_description = "XFeat: small distinctive spots and their fingerprints"
    model.license = "Apache 2.0"
    model.save(str(OUT / "Spots.mlpackage"))
    return net


def things():
    from transformers import DFineForObjectDetection
    from transformers.models.d_fine import modeling_d_fine as dfine

    def integral(self, corners, project):
        """The same sum as the original, written as a multiply that Core ML knows."""
        p = torch.softmax(corners.reshape(1, -1, 4, self.max_num_bins + 1), dim=-1)
        return (p * project.reshape(1, 1, 1, -1)).sum(-1)

    dfine.DFineIntegral.forward = integral

    class Named(nn.Module):
        def __init__(self):
            super().__init__()
            self.net = DFineForObjectDetection.from_pretrained(BUILDER / ".models" / "dfine-m-365", local_files_only=True, anchor_image_size=[640, 640])

        def forward(self, x):
            r = self.net(pixel_values=x, return_dict=True)
            p, kind = r.logits.sigmoid().max(-1)
            return p, kind.to(torch.int32), r.pred_boxes

    net = Named().eval()
    names = net.net.config.id2label
    (OUT / "Things.json").write_text(json.dumps([names[i] for i in range(len(names))], ensure_ascii=False))
    x = torch.rand(1, 3, 640, 640)
    with torch.no_grad():
        traced = torch.jit.trace(net, x, check_trace=False)
    model = ct.convert(
        traced,
        inputs=[ct.ImageType("picture", x.shape, scale=1 / 255, color_layout=ct.colorlayout.RGB)],
        outputs=[ct.TensorType("scores", dtype=np.float32), ct.TensorType("kinds"), ct.TensorType("boxes", dtype=np.float32)],
        minimum_deployment_target=ct.target.iOS18,
        compute_precision=ct.precision.FLOAT16,
    )
    model.short_description = "D-FINE medium, Objects365: 365 kinds of things"
    model.license = "Apache 2.0"
    model.save(str(OUT / "Things.mlpackage"))
    return net


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for make in (spots, things):
        if len(sys.argv) > 1 and make.__name__ not in sys.argv[1:]:
            continue
        t = time.time()
        make()
        print(make.__name__, "converted in", round(time.time() - t), "s")
